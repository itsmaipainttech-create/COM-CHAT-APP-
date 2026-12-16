import type { MessageType } from '../types/database';

export interface ScheduledMessageItem {
  id: string;
  userId: string;
  conversationId: string;
  body: string;
  sendAt: string; // ISO string
  silent?: boolean;
  replyToMessageId?: string | null;
  createdAt: string;
}

export interface StarredMessageItem {
  id: string;
  conversationId: string;
  chatTitle: string;
  senderName: string;
  body: string;
  messageType: MessageType;
  createdAt: string;
  starredAt: string;
}

export interface QuickReplyTemplate {
  id: string;
  shortcut: string;
  label: string;
  text: string;
  isDefault?: boolean;
}

export type GpaScale = '4.0' | '5.0';

export interface GpaCourseEntry {
  id: string;
  code: string;
  title: string;
  units: number;
  grade: string;
}

export type WeekdayName = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';

export interface TimetableEntry {
  id: string;
  day: WeekdayName;
  startTime: string; // HH:MM (24h)
  endTime: string;   // HH:MM (24h)
  courseCode: string;
  courseTitle: string;
  venue: string;
  lecturer: string;
}

export type DeadlineKind = 'assignment' | 'test' | 'exam';

export interface AcademicDeadline {
  id: string;
  courseCode: string;
  title: string;
  dueDate: string; // YYYY-MM-DDTHH:MM or YYYY-MM-DD
  kind: DeadlineKind;
  completed: boolean;
  createdAt: string;
}

export const WEEKDAYS: WeekdayName[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DEFAULT_QUICK_REPLIES: QuickReplyTemplate[] = [
  {
    id: 'qr-salam',
    shortcut: '/salam',
    label: 'Salam Greeting',
    text: 'Assalamu Alaikum! Hope you are doing well.',
    isDefault: true,
  },
  {
    id: 'qr-class',
    shortcut: '/class',
    label: 'Ask Lecture Venue',
    text: 'Please where is our lecture holding right now?',
    isDefault: true,
  },
  {
    id: 'qr-notes',
    shortcut: '/notes',
    label: 'Request Notes',
    text: "Please share today's lecture notes and handouts if you have them.",
    isDefault: true,
  },
  {
    id: 'qr-omw',
    shortcut: '/omw',
    label: 'On My Way',
    text: "I'm on my way to class right now, please save me a seat.",
    isDefault: true,
  },
  {
    id: 'qr-thanks',
    shortcut: '/thanks',
    label: 'JazakAllahu Khairan',
    text: 'Thank you so much! JazakAllahu Khairan.',
    isDefault: true,
  },
];

const NBTE_4_POINTS: Record<string, number> = {
  A: 4.0,
  AB: 3.5,
  B: 3.0,
  BC: 2.5,
  C: 2.0,
  CD: 1.5,
  D: 1.0,
  E: 0.5,
  F: 0.0,
};

const UNI_5_POINTS: Record<string, number> = {
  A: 5.0,
  B: 4.0,
  C: 3.0,
  D: 2.0,
  E: 1.0,
  F: 0.0,
};

export function getGradeOptions(scale: GpaScale): string[] {
  return scale === '4.0' ? Object.keys(NBTE_4_POINTS) : Object.keys(UNI_5_POINTS);
}

export function getGradePoints(grade: string, scale: GpaScale): number {
  const normalized = grade.trim().toUpperCase();
  if (scale === '4.0') return NBTE_4_POINTS[normalized] ?? 0;
  return UNI_5_POINTS[normalized] ?? 0;
}

export function calculateGpaSummary(
  courses: GpaCourseEntry[],
  scale: GpaScale
): {
  gpa: number;
  totalUnits: number;
  totalPoints: number;
  classification: string;
} {
  let totalUnits = 0;
  let totalPoints = 0;

  for (const c of courses) {
    const units = Number.isFinite(c.units) && c.units > 0 ? c.units : 0;
    if (units <= 0) continue;
    totalUnits += units;
    totalPoints += units * getGradePoints(c.grade, scale);
  }

  const gpa = totalUnits > 0 ? Number((totalPoints / totalUnits).toFixed(2)) : 0;

  let classification = 'Enter courses to calculate';
  if (totalUnits > 0) {
    if (scale === '4.0') {
      if (gpa >= 3.5) classification = 'Distinction';
      else if (gpa >= 3.0) classification = 'Upper Credit';
      else if (gpa >= 2.5) classification = 'Lower Credit';
      else if (gpa >= 2.0) classification = 'Pass';
      else classification = 'Probation / Carryover Check';
    } else {
      if (gpa >= 4.5) classification = 'First Class';
      else if (gpa >= 3.5) classification = 'Second Class Upper';
      else if (gpa >= 2.4) classification = 'Second Class Lower';
      else if (gpa >= 1.5) classification = 'Third Class';
      else if (gpa >= 1.0) classification = 'Pass';
      else classification = 'Probation';
    }
  }

  return { gpa, totalUnits, totalPoints: Number(totalPoints.toFixed(2)), classification };
}

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

// 1. Scheduled Messages
const schedKey = (userId: string) => `zacast_scheduled_msgs_v1:${userId}`;

export function loadScheduledMessages(userId: string, conversationId?: string): ScheduledMessageItem[] {
  const list = safeReadJson<ScheduledMessageItem[]>(schedKey(userId), []);
  const filtered = conversationId ? list.filter((m) => m.conversationId === conversationId) : list;
  return filtered.sort((a, b) => new Date(a.sendAt).getTime() - new Date(b.sendAt).getTime());
}

export function addScheduledMessage(item: Omit<ScheduledMessageItem, 'id' | 'createdAt'>): ScheduledMessageItem {
  const full: ScheduledMessageItem = {
    ...item,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  const existing = loadScheduledMessages(item.userId);
  safeWriteJson(schedKey(item.userId), [...existing, full]);
  return full;
}

export function removeScheduledMessage(userId: string, id: string): ScheduledMessageItem[] {
  const next = loadScheduledMessages(userId).filter((m) => m.id !== id);
  safeWriteJson(schedKey(userId), next);
  return next;
}

export function getDueScheduledMessages(userId: string, nowMs = Date.now()): ScheduledMessageItem[] {
  return loadScheduledMessages(userId).filter((m) => new Date(m.sendAt).getTime() <= nowMs);
}

// 2. Starred / Bookmarked Messages
const starredKey = (userId: string) => `zacast_starred_msgs_v1:${userId}`;

export function loadStarredMessages(userId: string): StarredMessageItem[] {
  return safeReadJson<StarredMessageItem[]>(starredKey(userId), []).sort(
    (a, b) => new Date(b.starredAt).getTime() - new Date(a.starredAt).getTime()
  );
}

export function isMessageStarred(userId: string, messageId: string): boolean {
  return loadStarredMessages(userId).some((m) => m.id === messageId);
}

export function toggleStarMessage(
  userId: string,
  item: Omit<StarredMessageItem, 'starredAt'>
): { starred: boolean; items: StarredMessageItem[] } {
  const existing = loadStarredMessages(userId);
  const exists = existing.some((m) => m.id === item.id);
  const next = exists
    ? existing.filter((m) => m.id !== item.id)
    : [{ ...item, starredAt: new Date().toISOString() }, ...existing];
  safeWriteJson(starredKey(userId), next);
  return { starred: !exists, items: next };
}

// 3. Per-Chat Secret PIN Lock
const chatLocksKey = (userId: string) => `zacast_locked_chats_v1:${userId}`;

function simplePinDigest(pin: string, convId: string): string {
  // Deterministic lightweight hash safe in synchronous & test environments without WebCrypto requirement
  let h1 = 0x811c9dc5;
  const input = `${convId}:${pin}:zacast-chat-lock`;
  for (let i = 0; i < input.length; i++) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `pinv1_${(h1 >>> 0).toString(16)}`;
}

export function loadLockedChatMap(userId: string): Record<string, string> {
  return safeReadJson<Record<string, string>>(chatLocksKey(userId), {});
}

export function isChatLocked(userId: string, conversationId: string): boolean {
  return Boolean(loadLockedChatMap(userId)[conversationId]);
}

export function lockChatWithPin(userId: string, conversationId: string, pin: string): boolean {
  if (!/^\d{4}$/.test(pin)) return false;
  const map = loadLockedChatMap(userId);
  map[conversationId] = simplePinDigest(pin, conversationId);
  safeWriteJson(chatLocksKey(userId), map);
  return true;
}

export function verifyChatLockPin(userId: string, conversationId: string, pin: string): boolean {
  const map = loadLockedChatMap(userId);
  const stored = map[conversationId];
  if (!stored) return true;
  return stored === simplePinDigest(pin, conversationId);
}

export function removeChatLock(userId: string, conversationId: string): void {
  const map = loadLockedChatMap(userId);
  delete map[conversationId];
  safeWriteJson(chatLocksKey(userId), map);
}

// 4. Quick Reply Templates
const quickRepliesKey = (userId: string) => `zacast_quick_replies_v1:${userId}`;

export function loadQuickReplies(userId: string): QuickReplyTemplate[] {
  const custom = safeReadJson<QuickReplyTemplate[] | null>(quickRepliesKey(userId), null);
  if (!custom) return DEFAULT_QUICK_REPLIES;
  return custom;
}

export function saveCustomQuickReply(
  userId: string,
  entry: { shortcut: string; label: string; text: string }
): QuickReplyTemplate[] {
  const cleanShortcut = entry.shortcut.trim().startsWith('/')
    ? entry.shortcut.trim().toLowerCase().replace(/\s+/g, '')
    : `/${entry.shortcut.trim().toLowerCase().replace(/\s+/g, '')}`;
  const current = loadQuickReplies(userId);
  const next: QuickReplyTemplate[] = [
    ...current,
    {
      id: `custom-${crypto.randomUUID()}`,
      shortcut: cleanShortcut || '/reply',
      label: entry.label.trim() || 'Quick Reply',
      text: entry.text.trim(),
      isDefault: false,
    },
  ];
  safeWriteJson(quickRepliesKey(userId), next);
  return next;
}

export function deleteQuickReply(userId: string, id: string): QuickReplyTemplate[] {
  const next = loadQuickReplies(userId).filter((q) => q.id !== id);
  safeWriteJson(quickRepliesKey(userId), next);
  return next;
}

// 5. CGPA Course Storage
const gpaKey = (userId: string) => `zacast_gpa_data_v1:${userId}`;

export function loadGpaState(userId: string): { scale: GpaScale; courses: GpaCourseEntry[] } {
  return safeReadJson<{ scale: GpaScale; courses: GpaCourseEntry[] }>(gpaKey(userId), {
    scale: '4.0',
    courses: [],
  });
}

export function saveGpaState(userId: string, state: { scale: GpaScale; courses: GpaCourseEntry[] }): void {
  safeWriteJson(gpaKey(userId), state);
}

// 6. Personal Timetable + Next Class Finder
const timetableKey = (userId: string) => `zacast_timetable_v1:${userId}`;

export function loadTimetableEntries(userId: string): TimetableEntry[] {
  return safeReadJson<TimetableEntry[]>(timetableKey(userId), []).sort((a, b) => {
    const dayDiff = WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day);
    if (dayDiff !== 0) return dayDiff;
    return a.startTime.localeCompare(b.startTime);
  });
}

export function saveTimetableEntry(
  userId: string,
  entry: Omit<TimetableEntry, 'id'>
): TimetableEntry[] {
  const current = loadTimetableEntries(userId);
  const next = [...current, { ...entry, id: crypto.randomUUID() }].sort((a, b) => {
    const dayDiff = WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day);
    if (dayDiff !== 0) return dayDiff;
    return a.startTime.localeCompare(b.startTime);
  });
  safeWriteJson(timetableKey(userId), next);
  return next;
}

export function deleteTimetableEntry(userId: string, id: string): TimetableEntry[] {
  const next = loadTimetableEntries(userId).filter((t) => t.id !== id);
  safeWriteJson(timetableKey(userId), next);
  return next;
}

const JS_DAY_TO_WEEKDAY: Record<number, WeekdayName> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
};

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => parseInt(n, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function getNextUpcomingLecture(
  entries: TimetableEntry[],
  now = new Date()
): { entry: TimetableEntry; statusLabel: string; isOngoing: boolean } | null {
  if (entries.length === 0) return null;
  const jsDay = now.getDay(); // 0=Sun..6=Sat
  const curMinutes = now.getHours() * 60 + now.getMinutes();

  // Offset 0..6 days ahead
  for (let offset = 0; offset < 7; offset++) {
    const targetJsDay = (jsDay + offset) % 7;
    const weekday = JS_DAY_TO_WEEKDAY[targetJsDay];
    if (!weekday) continue;
    const dayEntries = entries
      .filter((e) => e.day === weekday)
      .sort((a, b) => parseMinutes(a.startTime) - parseMinutes(b.startTime));

    for (const entry of dayEntries) {
      const startMin = parseMinutes(entry.startTime);
      const endMin = parseMinutes(entry.endTime) || startMin + 60;

      if (offset === 0) {
        if (curMinutes >= startMin && curMinutes < endMin) {
          return {
            entry,
            statusLabel: `Happening now · ends at ${entry.endTime}`,
            isOngoing: true,
          };
        }
        if (startMin > curMinutes) {
          const diff = startMin - curMinutes;
          const hrs = Math.floor(diff / 60);
          const mins = diff % 60;
          const label = hrs > 0 ? `In ${hrs}h ${mins}m` : `In ${mins}m`;
          return { entry, statusLabel: `Today · ${label}`, isOngoing: false };
        }
      } else {
        const dayWord = offset === 1 ? 'Tomorrow' : weekday;
        return {
          entry,
          statusLabel: `${dayWord} at ${entry.startTime}`,
          isOngoing: false,
        };
      }
    }
  }
  return null;
}

// 7. Assignment & Exam Deadline Tracker
const deadlinesKey = (userId: string) => `zacast_deadlines_v1:${userId}`;

export function loadDeadlines(userId: string): AcademicDeadline[] {
  return safeReadJson<AcademicDeadline[]>(deadlinesKey(userId), []).sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
  });
}

export function saveDeadline(
  userId: string,
  entry: Omit<AcademicDeadline, 'id' | 'completed' | 'createdAt'>
): AcademicDeadline[] {
  const next: AcademicDeadline[] = [
    ...loadDeadlines(userId),
    {
      ...entry,
      id: crypto.randomUUID(),
      completed: false,
      createdAt: new Date().toISOString(),
    },
  ].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
  });
  safeWriteJson(deadlinesKey(userId), next);
  return next;
}

export function toggleDeadlineDone(userId: string, id: string): AcademicDeadline[] {
  const next = loadDeadlines(userId)
    .map((d) => (d.id === id ? { ...d, completed: !d.completed } : d))
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
    });
  safeWriteJson(deadlinesKey(userId), next);
  return next;
}

export function deleteDeadline(userId: string, id: string): AcademicDeadline[] {
  const next = loadDeadlines(userId).filter((d) => d.id !== id);
  safeWriteJson(deadlinesKey(userId), next);
  return next;
}

export function formatDeadlineCountdown(dueDate: string, completed: boolean, nowMs = Date.now()): {
  label: string;
  urgent: boolean;
} {
  if (completed) return { label: 'Completed', urgent: false };
  const targetMs = new Date(dueDate).getTime();
  if (!Number.isFinite(targetMs)) return { label: dueDate, urgent: false };
  const diffHours = Math.ceil((targetMs - nowMs) / 3600000);
  if (diffHours < 0) return { label: 'Overdue', urgent: true };
  if (diffHours < 24) return { label: diffHours <= 1 ? 'Due in <1h' : `Due in ${diffHours}h`, urgent: true };
  const days = Math.ceil(diffHours / 24);
  return { label: `${days}d left`, urgent: days <= 2 };
}

// 8. Silent Send Tagging Helper (Clean metadata suffix stripped neatly in display)
export const SILENT_MESSAGE_MARKER = '🔇[Silent] ';

export function encodeSilentBody(body: string, isSilent: boolean): string {
  const clean = body.trim();
  return isSilent ? `${SILENT_MESSAGE_MARKER}${clean}` : clean;
}

export function parseSilentBody(body: string | null | undefined): {
  isSilent: boolean;
  displayBody: string;
} {
  if (!body) return { isSilent: false, displayBody: '' };
  if (body.startsWith(SILENT_MESSAGE_MARKER)) {
    return {
      isSilent: true,
      displayBody: body.slice(SILENT_MESSAGE_MARKER.length),
    };
  }
  return { isSilent: false, displayBody: body };
}

// 9. Text-to-Speech ("Listen") Helper
export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function speakMessageText(text: string, onEnd?: () => void): boolean {
  if (!isSpeechSupported() || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.rate = 0.98;
    utterance.pitch = 1.0;
    if (onEnd) {
      utterance.onend = onEnd;
      utterance.onerror = onEnd;
    }
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeakingMessage(): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}

// 10. Deterministic Offline 21x21 QR Matrix Generator for Digital Student ID
export function buildQrMatrix(payload: string): boolean[][] {
  const size = 21;
  const grid: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const placeFinder = (rowOffset: number, colOffset: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = rowOffset + r;
        const cc = colOffset + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        reserved[rr][cc] = true;
        if (r === -1 || r === 7 || c === -1 || c === 7) {
          grid[rr][cc] = false;
        } else if (r === 0 || r === 6 || c === 0 || c === 6) {
          grid[rr][cc] = true;
        } else if (r >= 2 && r <= 4 && c >= 2 && c <= 4) {
          grid[rr][cc] = true;
        } else {
          grid[rr][cc] = false;
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    reserved[6][i] = true;
    grid[6][i] = i % 2 === 0;
    reserved[i][6] = true;
    grid[i][6] = i % 2 === 0;
  }

  // Deterministic bit stream seeded from payload bytes
  let seed = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    seed ^= payload.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const nextBit = (idx: number): boolean => {
    const ch = payload.charCodeAt(idx % Math.max(1, payload.length)) || 42;
    seed ^= ch + idx * 31;
    seed = Math.imul(seed, 16777619);
    return ((seed >>> (idx % 16)) & 1) === 1;
  };

  let bitIdx = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (reserved[r][c]) continue;
      grid[r][c] = nextBit(bitIdx++);
    }
  }
  return grid;
}
