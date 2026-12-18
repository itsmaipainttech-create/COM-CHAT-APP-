import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  Bookmark,
  CalendarClock,
  Lock,
  MessageSquarePlus,
  Pin,
  Search,
  Send,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  formatTimeShort,
  normalizeStrictProgrammeLevel,
  resolveBrandLogoUrl,
  sendPendingStudentMessage,
  supabase,
} from '../lib/supabase';
import { formatMessagePreview } from '../lib/pollCodec';
import { FormattedMessageText } from '../lib/textFormatter';
import {
  getNextUpcomingLecture,
  loadLockedChatMap,
  loadTimetableEntries,
  parseSilentBody,
  verifyChatLockPin,
} from '../lib/plusFeatures';
import type { ConversationSummary, Profile } from '../types/database';
import { Avatar } from './Avatar';
import { TransparentLogo } from './TransparentLogo';
import type { StudentToolTab } from './StudentToolsModal';

interface ChatsPanelProps {
  conversations: ConversationSummary[];
  selectedConversationId: string | null;
  currentUser: Profile;
  allProfiles: Profile[];
  loading: boolean;
  isAIOpen?: boolean;
  activeStatusUserIds?: Set<string>;
  onlineUserIds?: Set<string>;
  brandLogo?: string;
  onSelectConversation: (conv: ConversationSummary) => void;
  onViewProfile?: (profile: Profile) => void;
  onOpenAI?: () => void;
  onOpenTools?: (tab?: StudentToolTab) => void;
  onRefresh: () => void;
}

type ChatFolderFilter = 'all' | 'unread' | 'direct' | 'groups' | 'archived';

export const ChatsPanel: React.FC<ChatsPanelProps> = ({
  conversations,
  selectedConversationId,
  currentUser,
  allProfiles,
  loading,
  isAIOpen = false,
  activeStatusUserIds,
  onlineUserIds,
  brandLogo,
  onSelectConversation,
  onViewProfile,
  onOpenAI,
  onOpenTools,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ChatFolderFilter>('all');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingModalOpen, setPendingModalOpen] = useState(false);
  const [pendingName, setPendingName] = useState('');
  const [pendingAdm, setPendingAdm] = useState('');
  const [pendingBody, setPendingBody] = useState('');
  const [pendingSending, setPendingSending] = useState(false);
  const [pendingSuccess, setPendingSuccess] = useState<string | null>(null);

  // Per-chat PIN lock & Next Lecture smart bar
  const [lockedChatMap, setLockedChatMap] = useState<Record<string, string>>(() =>
    loadLockedChatMap(currentUser.id)
  );
  const [unlockTargetConv, setUnlockTargetConv] = useState<ConversationSummary | null>(null);
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  useEffect(() => {
    setLockedChatMap(loadLockedChatMap(currentUser.id));
    const syncLocks = () => setLockedChatMap(loadLockedChatMap(currentUser.id));
    window.addEventListener('zacast-chat-locks-updated', syncLocks);
    return () => window.removeEventListener('zacast-chat-locks-updated', syncLocks);
  }, [currentUser.id]);

  const nextLecture = useMemo(
    () => getNextUpcomingLecture(loadTimetableEntries(currentUser.id)),
    [currentUser.id]
  );

  const showAIRow = useMemo(() => {
    if (!onOpenAI || filter === 'archived' || filter === 'groups') return false;
    const q = search.trim().toLowerCase();
    if (!q) return filter === 'all';
    return 'zacast ai assistant translate study meta'.includes(q) || q.includes('ai');
  }, [onOpenAI, filter, search]);

  const folderCounts = useMemo(() => {
    let unread = 0;
    let directUnread = 0;
    let groupUnread = 0;
    for (const c of conversations) {
      if (c.member_state?.is_archived) continue;
      if (c.unread_count > 0) {
        unread += 1;
        if (c.conversation_type === 'group') groupUnread += 1;
        else directUnread += 1;
      }
    }
    return { unread, directUnread, groupUnread };
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations
      .filter((c) => {
        const isArchived = Boolean(c.member_state?.is_archived);
        if (filter === 'archived') return isArchived;
        if (isArchived) return false;
        if (filter === 'unread' && c.unread_count === 0) return false;
        if (filter === 'direct' && c.conversation_type !== 'direct') return false;
        if (filter === 'groups' && c.conversation_type !== 'group') return false;
        if (!q) return true;
        const title =
          c.conversation_type === 'group'
            ? c.group?.name || c.title || ''
            : c.other_user?.full_name || '';
        const adm = c.other_user?.admission_number || '';
        return title.toLowerCase().includes(q) || adm.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const aPin = a.member_state?.is_pinned ? 1 : 0;
        const bPin = b.member_state?.is_pinned ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        const aTime = new Date(a.last_message_at || a.created_at).getTime();
        const bTime = new Date(b.last_message_at || b.created_at).getTime();
        return bTime - aTime;
      });
  }, [conversations, search, filter]);

  const handleOpenConversationCard = (conv: ConversationSummary) => {
    if (lockedChatMap[conv.id]) {
      setUnlockTargetConv(conv);
      setUnlockPin('');
      setUnlockError(null);
      return;
    }
    onSelectConversation(conv);
  };

  const handleUnlockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockTargetConv) return;
    if (!verifyChatLockPin(currentUser.id, unlockTargetConv.id, unlockPin)) {
      setUnlockError('Incorrect 4-digit chat PIN.');
      return;
    }
    const target = unlockTargetConv;
    setUnlockTargetConv(null);
    setUnlockPin('');
    setUnlockError(null);
    onSelectConversation(target);
  };

  const directoryUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return allProfiles.filter((p) => {
      if (p.id === currentUser.id) return false;
      if (!q) return true;
      return (
        p.full_name.toLowerCase().includes(q) ||
        p.admission_number.toLowerCase().includes(q)
      );
    });
  }, [allProfiles, currentUser.id, userSearch]);

  const handleStartDirectChat = async (targetUser: Profile) => {
    setCreating(true);
    setErrorMsg(null);
    try {
      const { data: convId, error } = await supabase.rpc('get_or_create_direct_conversation', {
        p_other_user_id: targetUser.id,
      });
      if (error) throw error;

      setNewChatOpen(false);
      onRefresh();
      const existing = conversations.find((c) => c.id === convId);
      if (existing) {
        onSelectConversation(existing);
      } else {
        onSelectConversation({
          id: convId,
          conversation_type: 'direct',
          title: null,
          avatar_url: null,
          last_message_id: null,
          last_message_at: null,
          created_at: new Date().toISOString(),
          other_user: targetUser,
          unread_count: 0,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open chat.');
    } finally {
      setCreating(false);
    }
  };

  const handleSendPendingMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingName.trim() || !pendingBody.trim()) {
      setErrorMsg('Enter the student name and your message.');
      return;
    }
    setPendingSending(true);
    setErrorMsg(null);
    setPendingSuccess(null);
    try {
      const res = await sendPendingStudentMessage({
        departmentId: currentUser.department_id,
        programmeLevel: normalizeStrictProgrammeLevel(currentUser.programme_level),
        targetName: pendingName.trim(),
        targetAdmissionNumber: pendingAdm.trim() || undefined,
        body: pendingBody.trim(),
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not queue message.');
        return;
      }
      if (res.delivered_directly && res.conversation_id) {
        setPendingModalOpen(false);
        setNewChatOpen(false);
        setPendingName('');
        setPendingAdm('');
        setPendingBody('');
        onRefresh();
        const existing = conversations.find((c) => c.id === res.conversation_id);
        if (existing) onSelectConversation(existing);
      } else {
        setPendingSuccess(
          `Message queued for ${pendingName.trim()}. They will receive it automatically as soon as they create their account!`
        );
        setPendingBody('');
      }
    } finally {
      setPendingSending(false);
    }
  };

  return (
    <div className="relative flex flex-col h-full w-full max-w-full overflow-hidden bg-white dark:bg-[#111B21]">
      {/* Search + New Chat + Student Tools */}
      <div className="p-3 border-b border-slate-100 dark:border-[#222E35] space-y-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats or admission no..."
              className="w-full min-w-0 min-h-[40px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#087A45] dark:focus:ring-[#00A884]"
            />
          </div>
          {onOpenTools && (
            <button
              type="button"
              onClick={() => onOpenTools('saved')}
              aria-label="Starred Messages and Student Tools"
              title="Bookmarks & Student Hub"
              className="min-h-[40px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] hover:bg-[#E6F4EC] dark:hover:bg-[#2A3942] text-[#087A45] dark:text-[#00A884] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bookmark className="w-4 h-4" />
              <span className="hidden sm:inline">Saved</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setNewChatOpen(true)}
            aria-label="New private chat"
            className="min-h-[40px] px-3 rounded-xl bg-[#087A45] dark:bg-[#00A884] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>New</span>
          </button>
        </div>

        {/* Smart Chat Folders */}
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F4F6F8] dark:bg-[#202C33] overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All', count: 0 },
              { id: 'unread', label: 'Unread', count: folderCounts.unread },
              { id: 'direct', label: 'Direct', count: folderCounts.directUnread },
              { id: 'groups', label: 'Groups', count: folderCounts.groupUnread },
              { id: 'archived', label: 'Archived', count: 0 },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`flex-1 min-w-fit px-2 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-[#111B21] text-[#007A33] dark:text-[#00A884] shadow-2xs'
                  : 'text-slate-600 dark:text-[#8696A0]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count > 0 && (
                <span className="text-[10px] font-bold tabular-nums opacity-85">({tab.count})</span>
              )}
            </button>
          ))}
        </div>

        {/* Next Lecture Smart Banner (if timetable exists) */}
        {nextLecture && onOpenTools && (
          <button
            type="button"
            onClick={() => onOpenTools('timetable')}
            className="w-full px-3 py-2 rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B]/40 border border-[#087A45]/20 dark:border-[#00A884]/30 flex items-center justify-between gap-2 text-left cursor-pointer hover:opacity-95"
          >
            <span className="text-[11px] font-bold text-[#007A33] dark:text-[#00A884] inline-flex items-center gap-1.5 min-w-0 truncate">
              <CalendarClock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Next: {nextLecture.entry.courseCode} · {nextLecture.entry.venue}
              </span>
            </span>
            <span className="text-[10px] font-bold text-[#0B2348] dark:text-emerald-200 shrink-0 whitespace-nowrap">
              {nextLecture.statusLabel}
            </span>
          </button>
        )}
      </div>

      {/* Chat List with subtle department logo watermark */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0">
          <TransparentLogo
            src={resolveBrandLogoUrl(brandLogo)}
            alt=""
            className="w-56 h-56 object-contain opacity-[0.065] dark:opacity-[0.055]"
          />
        </div>
        <div className="relative z-10 h-full overflow-y-auto scroll-smooth-touch pb-20 divide-y divide-slate-100 dark:divide-slate-800">
        {showAIRow && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.99 }}
            onClick={onOpenAI}
            className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
              isAIOpen
                ? 'bg-[#E6F4EC] dark:bg-emerald-950/35'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <div className="w-11 h-11 rounded-full zacast-ai-ring p-[2.5px] shrink-0 shadow-xs">
              <div className="w-full h-full rounded-full bg-white dark:bg-slate-900 flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-[#087A45]" />
              </div>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#007A33] dark:text-white truncate">
                  ZACAST AI
                </span>
                <span className="text-[10px] font-bold text-[#087A45] shrink-0">
                  Assistant
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                Ask anything · Translate (Hausa / English) · Study help
              </p>
            </div>
          </motion.button>
        )}

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Loading conversations...</div>
        ) : filteredConversations.length === 0 ? (
          <div className="p-8 text-center">
            <Users className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              {filter === 'archived' ? 'No archived chats' : 'No conversations yet'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Tap New to message a classmate by name or admission number.
            </p>
          </div>
        ) : (
          filteredConversations.map((conv) => {
            const isGroup = conv.conversation_type === 'group';
            const title = isGroup
              ? conv.group?.name || conv.title || 'Group Chat'
              : conv.other_user?.full_name || 'Student';
            const avatar = isGroup ? conv.group?.avatar_url : conv.other_user?.avatar_url;
            const active = selectedConversationId === conv.id;
            const isLocked = Boolean(lockedChatMap[conv.id]);
            const hasStatus = Boolean(
              !isGroup && conv.other_user?.id && activeStatusUserIds?.has(conv.other_user.id)
            );
            const rawBody = conv.last_message?.body
              ? parseSilentBody(conv.last_message.body).displayBody
              : conv.last_message?.body;
            const preview = isLocked
              ? 'Locked chat · Tap to enter PIN'
              : conv.last_message
                ? conv.last_message.is_deleted_for_everyone
                  ? 'Message deleted'
                  : formatMessagePreview(rawBody, conv.last_message.message_type)
                : 'Tap to start chatting';

            return (
              <motion.div
                key={conv.id}
                whileTap={{ scale: 0.99 }}
                onClick={() => handleOpenConversationCard(conv)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenConversationCard(conv);
                  }
                }}
                className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#E6F4EC] dark:bg-[#2A3942]'
                    : 'hover:bg-slate-50 dark:hover:bg-[#202C33]/80'
                }`}
              >
                <div
                  onClick={(e) => {
                    if (!isGroup && conv.other_user && onViewProfile) {
                      e.stopPropagation();
                      onViewProfile(conv.other_user);
                    }
                  }}
                  className={!isGroup && onViewProfile ? 'cursor-pointer shrink-0' : 'shrink-0'}
                >
                  <Avatar
                    src={avatar}
                    name={title}
                    size="md"
                    isOnline={Boolean(
                      conv.other_user?.is_online ||
                        (conv.other_user?.id && onlineUserIds?.has(conv.other_user.id))
                    )}
                    showOnline={!isGroup}
                    hasActiveStatus={hasStatus}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#0A2E1A] dark:text-[#E9EDEF] truncate inline-flex items-center gap-1.5">
                      <span className="truncate">{title}</span>
                      {!isGroup && conv.other_user?.is_lecturer && (
                        <span className="text-[10px] font-bold text-[#087A45] dark:text-[#00A884] shrink-0">
                          · Lecturer
                        </span>
                      )}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-[#8696A0] shrink-0 tabular-nums">
                      {formatTimeShort(conv.last_message_at || conv.created_at)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className="text-xs text-slate-600 dark:text-[#8696A0] truncate flex items-center gap-1">
                      {isLocked && <Lock className="w-3 h-3 text-[#087A45] dark:text-[#00A884] shrink-0" />}
                      <span className="truncate">
                        {isLocked ? preview : <FormattedMessageText text={preview} />}
                      </span>
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {conv.member_state?.is_pinned && (
                        <Pin className="w-3 h-3 text-slate-400" aria-label="Pinned" />
                      )}
                      {conv.member_state?.is_archived && (
                        <Archive className="w-3 h-3 text-slate-400" aria-label="Archived" />
                      )}
                      {conv.unread_count > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#087A45] dark:bg-[#00A884] text-white dark:text-[#111B21] text-[11px] font-bold flex items-center justify-center tabular-nums">
                          {conv.unread_count}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            );
          })
        )}
        </div>
      </div>

      {onOpenAI && (
        <button
          type="button"
          onClick={onOpenAI}
          aria-label="Open ZACAST AI Assistant"
          title="Ask ZACAST AI"
          className="absolute bottom-4 right-4 z-10 w-12 h-12 rounded-full zacast-ai-ring p-[3px] shadow-lg hover:scale-105 active:scale-95 transition-transform cursor-pointer"
        >
          <span className="w-full h-full rounded-full bg-white dark:bg-slate-900 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-[#087A45]" />
          </span>
        </button>
      )}

      {/* New Private Chat Directory Modal */}
      <AnimatePresence>
        {newChatOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden flex flex-col max-h-[82vh]"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
                <h3 className="text-base font-bold text-[#007A33] dark:text-white">Start Private Chat</h3>
                <button
                  type="button"
                  onClick={() => {
                    setNewChatOpen(false);
                    setPendingModalOpen(false);
                  }}
                  className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 border-b border-slate-100 dark:border-slate-800 space-y-2">
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search by full name or admission number..."
                  autoFocus
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
                {errorMsg && <p className="text-xs text-red-600">{errorMsg}</p>}
                {pendingSuccess && (
                  <p className="text-xs text-[#007A33] dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg px-2.5 py-2">
                    {pendingSuccess}
                  </p>
                )}
              </div>

              {pendingModalOpen ? (
                <form onSubmit={handleSendPendingMessage} className="p-4 space-y-3 overflow-y-auto">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-[#007A33] dark:text-emerald-300">
                      Message Student Not Yet on App
                    </p>
                    <button
                      type="button"
                      onClick={() => setPendingModalOpen(false)}
                      className="text-xs font-semibold text-slate-500 hover:underline cursor-pointer"
                    >
                      Back to list
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    If this student signs up later (using their name or admission number), all your messages will appear immediately in their Chats.
                  </p>
                  <input
                    type="text"
                    required
                    value={pendingName}
                    onChange={(e) => setPendingName(e.target.value)}
                    placeholder="Student full name *"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <input
                    type="text"
                    value={pendingAdm}
                    onChange={(e) => setPendingAdm(e.target.value)}
                    placeholder="Admission number (optional for ND 1)"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <textarea
                    required
                    rows={3}
                    value={pendingBody}
                    onChange={(e) => setPendingBody(e.target.value)}
                    placeholder="Write your message..."
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={pendingSending}
                    className="w-full min-h-[42px] rounded-xl bg-[#00843D] hover:bg-[#006B31] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {pendingSending ? 'Queueing...' : 'Send Message'}
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto scroll-smooth-touch divide-y divide-slate-100 dark:divide-slate-800">
                    {directoryUsers.length === 0 ? (
                      <div className="p-6 text-center space-y-2">
                        <p className="text-xs text-slate-500">No active registered user matches your search.</p>
                        <button
                          type="button"
                          onClick={() => {
                            const q = userSearch.trim();
                            if (/^\d{4,}$/.test(q.replace(/\D/g, ''))) {
                              setPendingAdm(q);
                              setPendingName('');
                            } else {
                              setPendingName(q);
                              setPendingAdm('');
                            }
                            setPendingModalOpen(true);
                          }}
                          className="min-h-[38px] px-3.5 rounded-xl bg-[#00843D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" /> Message Offline / Unregistered Student
                        </button>
                      </div>
                    ) : (
                      directoryUsers.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          disabled={creating}
                          onClick={() => void handleStartDirectChat(u)}
                          className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Avatar
                            src={u.avatar_url}
                            name={u.full_name}
                            size="sm"
                            isOnline={Boolean(u.is_online || onlineUserIds?.has(u.id))}
                            showOnline
                            hasActiveStatus={Boolean(activeStatusUserIds?.has(u.id))}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-[#0A2E1A] dark:text-white truncate">
                              {u.full_name}
                            </p>
                            <p className="text-xs text-slate-500 font-mono truncate">
                              {u.admission_number?.startsWith('NOADM-') || u.admission_number?.startsWith('TEMP-')
                                ? 'No Admission No.'
                                : u.admission_number}{' '}
                              · {normalizeStrictProgrammeLevel(u.programme_level)}
                            </p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                  <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingName(userSearch.trim());
                        setPendingModalOpen(true);
                      }}
                      className="w-full min-h-[38px] px-3 rounded-xl border border-[#00843D]/40 text-[#007A33] dark:text-emerald-300 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" /> Message Student Not Yet Registered
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Per-Chat Secret PIN Unlock Modal */}
      <AnimatePresence>
        {unlockTargetConv && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={() => setUnlockTargetConv(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onSubmit={handleUnlockSubmit}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" />
                  <span>Unlock Protected Chat</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setUnlockTargetConv(null)}
                  className="p-1.5 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8696A0]">
                Enter the 4-digit PIN to open{' '}
                <strong className="text-[#0B2348] dark:text-[#E9EDEF]">
                  {unlockTargetConv.conversation_type === 'group'
                    ? unlockTargetConv.group?.name || 'this group'
                    : unlockTargetConv.other_user?.full_name || 'this chat'}
                </strong>
                .
              </p>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                pattern="\d{4}"
                required
                autoFocus
                value={unlockPin}
                onChange={(e) => {
                  setUnlockPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setUnlockError(null);
                }}
                placeholder="••••"
                aria-label="4-digit chat PIN"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-base tracking-[0.45em] text-center font-mono"
              />
              {unlockError && <p className="text-xs text-red-600 font-medium">{unlockError}</p>}
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold cursor-pointer"
              >
                Unlock Chat
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
