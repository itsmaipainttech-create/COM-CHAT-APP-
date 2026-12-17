import type { MessageReaction } from '../types/database';

import { formatRichMessagePreview } from './richMessageCodec';
import { parseLectureAnnouncementMessage } from './announcementCodec';
import { parseSilentBody } from './plusFeatures';

export const POLL_PREFIX = '__ZACAST_POLL__:';
export const POLL_REACTION_PREFIX = 'poll:';

export interface PollOption {
  id: string;
  text: string;
}

export interface PollPayload {
  v: 1;
  id: string;
  question: string;
  allowMultiple: boolean;
  options: PollOption[];
}

export interface PollOptionStat {
  id: string;
  text: string;
  count: number;
  percent: number;
  votedByMe: boolean;
  voterIds: string[];
}

export interface PollResultsSummary {
  totalSelections: number;
  uniqueVoterCount: number;
  optionStats: PollOptionStat[];
}

export function encodePollPayload(input: {
  question: string;
  options: string[];
  allowMultiple: boolean;
}): string {
  const cleanQuestion = input.question.trim();
  const cleanOptions = input.options
    .map((o) => o.trim())
    .filter((o) => o.length > 0)
    .slice(0, 8);

  if (!cleanQuestion) {
    throw new Error('Poll question cannot be empty.');
  }
  if (cleanOptions.length < 2) {
    throw new Error('Poll must have at least 2 options.');
  }

  const payload: PollPayload = {
    v: 1,
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10),
    question: cleanQuestion,
    allowMultiple: Boolean(input.allowMultiple),
    options: cleanOptions.map((text, idx) => ({
      id: `opt${idx + 1}`,
      text,
    })),
  };

  return `${POLL_PREFIX}${JSON.stringify(payload)}`;
}

export function parsePollPayload(body: string | null | undefined): PollPayload | null {
  if (!body || !body.startsWith(POLL_PREFIX)) return null;
  try {
    const raw = JSON.parse(body.slice(POLL_PREFIX.length)) as Partial<PollPayload>;
    if (
      raw &&
      raw.v === 1 &&
      typeof raw.question === 'string' &&
      raw.question.trim().length > 0 &&
      Array.isArray(raw.options) &&
      raw.options.length >= 2
    ) {
      const validOptions = raw.options.filter(
        (o): o is PollOption =>
          Boolean(o) &&
          typeof o.id === 'string' &&
          o.id.length > 0 &&
          typeof o.text === 'string' &&
          o.text.trim().length > 0
      );
      if (validOptions.length < 2) return null;
      return {
        v: 1,
        id: typeof raw.id === 'string' ? raw.id : 'poll',
        question: raw.question.trim(),
        allowMultiple: Boolean(raw.allowMultiple),
        options: validOptions,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function isPollReaction(reaction: string | null | undefined): boolean {
  return Boolean(reaction && reaction.startsWith(POLL_REACTION_PREFIX));
}

export function makePollReactionKey(optionId: string): string {
  return `${POLL_REACTION_PREFIX}${optionId}`;
}

export function extractPollResults(
  poll: PollPayload,
  reactions: MessageReaction[] | undefined,
  currentUserId: string
): PollResultsSummary {
  const pollReactions = (reactions || []).filter((r) => isPollReaction(r.reaction));
  const uniqueVoters = new Set<string>();
  const votersByOption = new Map<string, Set<string>>();

  for (const opt of poll.options) {
    votersByOption.set(opt.id, new Set<string>());
  }

  for (const r of pollReactions) {
    const optId = r.reaction.slice(POLL_REACTION_PREFIX.length);
    const set = votersByOption.get(optId);
    if (set) {
      set.add(r.user_id);
      uniqueVoters.add(r.user_id);
    }
  }

  const uniqueVoterCount = uniqueVoters.size;
  let totalSelections = 0;
  for (const set of votersByOption.values()) {
    totalSelections += set.size;
  }

  const optionStats: PollOptionStat[] = poll.options.map((opt) => {
    const voterSet = votersByOption.get(opt.id) || new Set<string>();
    const count = voterSet.size;
    const percent =
      uniqueVoterCount > 0 ? Math.min(100, Math.round((count / uniqueVoterCount) * 100)) : 0;
    return {
      id: opt.id,
      text: opt.text,
      count,
      percent,
      votedByMe: voterSet.has(currentUserId),
      voterIds: Array.from(voterSet),
    };
  });

  return {
    totalSelections,
    uniqueVoterCount,
    optionStats,
  };
}

export const CALL_LOG_PREFIX = '__ZACAST_CALL__:';

export interface CallLogPayload {
  v: 1;
  callId: string;
  callType: 'voice' | 'video';
  outcome: 'no_answer' | 'missed' | 'declined' | 'ended';
  durationSeconds?: number;
}

export function encodeCallLogPayload(payload: Omit<CallLogPayload, 'v'>): string {
  const clean: CallLogPayload = {
    v: 1,
    callId: payload.callId,
    callType: payload.callType,
    outcome: payload.outcome,
    durationSeconds: payload.durationSeconds,
  };
  return `${CALL_LOG_PREFIX}${JSON.stringify(clean)}`;
}

export function parseCallLogPayload(body: string | null | undefined): CallLogPayload | null {
  if (!body || !body.startsWith(CALL_LOG_PREFIX)) return null;
  try {
    const raw = JSON.parse(body.slice(CALL_LOG_PREFIX.length)) as Partial<CallLogPayload>;
    if (
      raw &&
      raw.v === 1 &&
      typeof raw.callId === 'string' &&
      (raw.callType === 'voice' || raw.callType === 'video') &&
      (raw.outcome === 'no_answer' ||
        raw.outcome === 'missed' ||
        raw.outcome === 'declined' ||
        raw.outcome === 'ended')
    ) {
      return {
        v: 1,
        callId: raw.callId,
        callType: raw.callType,
        outcome: raw.outcome,
        durationSeconds: typeof raw.durationSeconds === 'number' ? raw.durationSeconds : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function formatCallDurationLabel(seconds?: number): string {
  if (!seconds || seconds <= 0) return '';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs} sec`;
  return `${mins} min ${secs.toString().padStart(2, '0')} sec`;
}

export function formatMessagePreview(
  body: string | null | undefined,
  messageType?: string
): string {
  const { displayBody } = parseSilentBody(body || '');
  const cleanBody = displayBody || body || '';

  const poll = parsePollPayload(cleanBody);
  if (poll) {
    return `📊 Poll: ${poll.question}`;
  }
  const callLog = parseCallLogPayload(cleanBody);
  if (callLog) {
    const typeLabel = callLog.callType === 'video' ? 'Video call' : 'Voice call';
    if (callLog.outcome === 'no_answer') return `📞 ${typeLabel} · No answer`;
    if (callLog.outcome === 'missed') return `📞 Missed ${typeLabel.toLowerCase()}`;
    if (callLog.outcome === 'declined') return `📞 ${typeLabel} · Declined`;
    const dur = formatCallDurationLabel(callLog.durationSeconds);
    return `📞 ${typeLabel}${dur ? ` · ${dur}` : ''}`;
  }
  const lecture = parseLectureAnnouncementMessage(cleanBody);
  if (lecture) {
    const first = lecture.lectures[0];
    return first
      ? `📢 Lecture: ${first.courseCode} (${first.time} · ${first.venue})`
      : '📢 Lecture Announcement';
  }
  const richPreview = formatRichMessagePreview(cleanBody);
  if (richPreview) {
    return richPreview;
  }
  if (cleanBody.trim().length > 0) {
    return cleanBody.trim();
  }
  if (messageType === 'voice') return '🎤 Voice message';
  if (messageType === 'audio') return '🎵 Audio';
  if (messageType === 'image') return '📷 Photo';
  if (messageType === 'video') return '🎥 Video';
  if (messageType === 'document') return '📄 Document';
  if (messageType === 'location') return '📍 Location';
  if (messageType) {
    return `[${messageType}]`;
  }
  return '[Media]';
}
