import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  AudioLines,
  BarChart3,
  BellOff,
  Bold,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Forward,
  Globe,
  Image as ImageIcon,
  Info,
  Italic,
  Link2,
  Lock,
  Mic,
  MoreVertical,
  Paperclip,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Sparkles,
  Square,
  Star,
  Strikethrough,
  Timer,
  Trash2,
  Unlock,
  User,
  UserX,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap,
  AlertCircle,
  Megaphone,
  Palette,
  RefreshCw,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  formatFileSize,
  formatTimeShort,
  isAllowedChatFile,
  resolveBrandLogoUrl,
  supabase,
  triggerRemotePush,
} from '../lib/supabase';
import { formatDisplayAdmission } from '../data/nd2StudentsRoster';
import { extractSupabaseErrorMessage, isNetworkConnectivityError } from '../lib/validation';
import {
  batchSignStorageUrls,
  compressImageForFastUpload,
  fastStorageUpload,
  getCachedSignedUrl,
  signSingleStorageUrl,
} from '../lib/mediaSpeed';
import {
  enqueueOutgoingMessage,
  loadQueuedMessages,
  removeQueuedMessage,
  saveQueuedMessages,
  updateQueuedMessageStatus,
} from '../lib/offlineQueue';
import {
  encodePollPayload,
  extractPollResults,
  formatCallDurationLabel,
  formatMessagePreview,
  isPollReaction,
  makePollReactionKey,
  parseCallLogPayload,
  parsePollPayload,
} from '../lib/pollCodec';
import { EMOJI_CATEGORIES, QUICK_REACTION_EMOJIS } from '../lib/emojiCatalog';
import {
  applyMarkdownFormat,
  extractMentionedIds,
  FormattedMessageText,
  getStandaloneEmojiCount,
  type TextFormatType,
} from '../lib/textFormatter';
import {
  buildLectureAnnouncementMessage,
  LECTURE_ANNOUNCEMENT_HEADING,
  parseLectureAnnouncementMessage,
  type LectureSlot,
} from '../lib/announcementCodec';
import {
  clearCachedChatMessages,
  getEffectiveClearedAt,
  loadCachedChatMessages,
  mergeCachedAndRemoteMessages,
  saveCachedChatMessages,
} from '../lib/offlineChatCache';
import {
  addScheduledMessage,
  deleteQuickReply,
  encodeSilentBody,
  getDueScheduledMessages,
  isChatLocked,
  loadQuickReplies,
  loadScheduledMessages,
  loadStarredMessages,
  lockChatWithPin,
  parseSilentBody,
  removeChatLock,
  removeScheduledMessage,
  saveCustomQuickReply,
  toggleStarMessage,
  type QuickReplyTemplate,
  type ScheduledMessageItem,
} from '../lib/plusFeatures';
import {
  AI_VOICE_PRESETS,
  buildChatNarrationSegments,
  buildSingleMessageNarration,
  loadSavedAIVoice,
  playZacastSpeech,
  prefetchZacastSpeech,
  saveAIVoice,
  stopZacastSpeech,
  type AIVoicePreset,
} from '../lib/aiVoiceClient';
import {
  BUILTIN_GIFS,
  BUILTIN_STICKERS,
  deleteCustomSticker,
  loadCustomStickers,
  saveCustomSticker,
  type CatalogGif,
  type CatalogSticker,
  type CustomStickerItem,
} from '../lib/stickerGifCatalog';
import {
  encodeGifPayload,
  encodeLinkCardPayload,
  encodeStickerPayload,
  isStickerMessageBody,
  parseGifPayload,
  parseLinkCardPayload,
  parseStatusReplyPayload,
  parseStickerPayload,
} from '../lib/richMessageCodec';
import type {
  AppRole,
  ConversationSummary,
  MessageAttachment,
  MessageRecord,
  Profile,
} from '../types/database';
import { Avatar } from './Avatar';
import { TransparentLogo } from './TransparentLogo';
import { VoiceMessagePlayer } from './VoiceMessagePlayer';
import { DocumentPreviewModal, type PreviewableDocument } from './DocumentPreviewModal';

interface ChatRoomProps {
  conversation: ConversationSummary;
  currentUser: Profile;
  globalRole: AppRole;
  isOnline: boolean;
  onlineUserIds?: Set<string>;
  conversations: ConversationSummary[];
  activeStatusUserIds?: Set<string>;
  brandLogo?: string;
  brandTitle?: string;
  onBack?: () => void;
  onStartCall: (targetUser: Profile, callType: 'voice' | 'video', conversationId: string) => void;
  onOpenGroupInfo?: (groupId: string) => void;
  onViewProfile?: (profile: Profile) => void;
  onAskAI?: (promptText: string) => void;
  onRefreshConversations: () => void;
}

const PAGE_SIZE = 30;
const DISAPPEARING_OPTIONS = [
  { label: 'Off', seconds: null as number | null },
  { label: '24 hours', seconds: 24 * 60 * 60 },
  { label: '7 days', seconds: 7 * 24 * 60 * 60 },
  { label: '90 days', seconds: 90 * 24 * 60 * 60 },
];

export const ChatRoom: React.FC<ChatRoomProps> = ({
  conversation,
  currentUser,
  globalRole,
  isOnline,
  onlineUserIds,
  conversations,
  activeStatusUserIds,
  brandLogo,
  brandTitle = 'ZACAST STUDENT CONNECT',
  onBack,
  onStartCall,
  onOpenGroupInfo,
  onViewProfile,
  onAskAI,
  onRefreshConversations,
}) => {
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [previewAttachment, setPreviewAttachment] = useState<PreviewableDocument | null>(null);
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const localClearedAtRef = useRef<string | null>(
    getEffectiveClearedAt(conversation.member_state?.cleared_at, conversation.id, currentUser.id)
  );
  const [replyTo, setReplyTo] = useState<MessageRecord | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageRecord | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<MessageRecord | null>(null);
  const [selectedMsgIds, setSelectedMsgIds] = useState<string[]>([]);
  const [showSelectionMore, setShowSelectionMore] = useState(false);
  const [deleteModalMsgs, setDeleteModalMsgs] = useState<MessageRecord[] | null>(null);
  const [composerSelection, setComposerSelection] = useState<{ start: number; end: number } | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showChatMenu, setShowChatMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Harassment or inappropriate content');

  const [activeEmojiCat, setActiveEmojiCat] = useState<string>(EMOJI_CATEGORIES[0].id);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollAllowMultiple, setPollAllowMultiple] = useState(true);
  const [disappearingModalOpen, setDisappearingModalOpen] = useState(false);
  const [disappearingSeconds, setDisappearingSeconds] = useState<number | null>(
    conversation.disappearing_seconds ?? null
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [mentionCandidates, setMentionCandidates] = useState<Profile[]>([]);
  const [mentionTrigger, setMentionTrigger] = useState<{ start: number; end: number; query: string } | null>(null);
  const [lectureModalOpen, setLectureModalOpen] = useState(false);
  const [lectureSlots, setLectureSlots] = useState<LectureSlot[]>([
    { courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' },
  ]);
  const [announcedBy, setAnnouncedBy] = useState(currentUser.full_name || '');

  // Plus Features State: Scheduled, Starred, Quick Replies, Silent Send, TTS Listen, Chat PIN Lock
  const [silentMode, setSilentMode] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [customScheduleAt, setCustomScheduleAt] = useState(() => {
    const t = new Date(Date.now() + 30 * 60 * 1000);
    t.setMinutes(t.getMinutes() - t.getTimezoneOffset());
    return t.toISOString().slice(0, 16);
  });
  const [scheduledItems, setScheduledItems] = useState<ScheduledMessageItem[]>(() =>
    loadScheduledMessages(currentUser.id, conversation.id)
  );
  const [starredIdSet, setStarredIdSet] = useState<Set<string>>(
    () => new Set(loadStarredMessages(currentUser.id).map((s) => s.id))
  );
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const [quickReplies, setQuickReplies] = useState<QuickReplyTemplate[]>(() =>
    loadQuickReplies(currentUser.id)
  );
  const [addingQuickReply, setAddingQuickReply] = useState(false);
  const [newQuickShortcut, setNewQuickShortcut] = useState('');
  const [newQuickLabel, setNewQuickLabel] = useState('');
  const [newQuickText, setNewQuickText] = useState('');
  const [chatLocked, setChatLocked] = useState(() => isChatLocked(currentUser.id, conversation.id));
  const [chatLockModalOpen, setChatLockModalOpen] = useState(false);
  const [chatLockPinInput, setChatLockPinInput] = useState('');
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [selectedAiVoice, setSelectedAiVoice] = useState<AIVoicePreset>(() =>
    loadSavedAIVoice(currentUser.id)
  );
  const [chatReaderActive, setChatReaderActive] = useState(false);
  const [chatReaderIndex, setChatReaderIndex] = useState(0);
  const [chatReaderTotal, setChatReaderTotal] = useState(0);
  const [chatReaderSender, setChatReaderSender] = useState('');
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);

  // Rich Composer Drawer (Emoji | GIF | Sticker), Custom Sticker Studio, Link Modal, Editing, Message Info
  const [composerDrawerTab, setComposerDrawerTab] = useState<'emoji' | 'gif' | 'sticker'>('emoji');
  const [pickerSearch, setPickerSearch] = useState('');
  const [customStickers, setCustomStickers] = useState<CustomStickerItem[]>(() =>
    loadCustomStickers(currentUser.id)
  );
  const [customStickerModalOpen, setCustomStickerModalOpen] = useState(false);
  const [stickerEmoji, setStickerEmoji] = useState('🎓');
  const [stickerText, setStickerText] = useState('');
  const [stickerBg, setStickerBg] = useState('#087A45');
  const [stickerShape, setStickerShape] = useState<'circle' | 'rounded' | 'badge'>('rounded');
  const [stickerImageUrl, setStickerImageUrl] = useState<string | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkHeading, setLinkHeading] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkNote, setLinkNote] = useState('');
  const [editingLinkMsg, setEditingLinkMsg] = useState<MessageRecord | null>(null);
  const [editingAnnouncementMsg, setEditingAnnouncementMsg] = useState<MessageRecord | null>(null);
  const [messageInfoTarget, setMessageInfoTarget] = useState<MessageRecord | null>(null);
  const [playedVoiceIds, setPlayedVoiceIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('zacast_voice_played_v1');
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });

  const readerSessionRef = useRef(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const typingTimeoutsRef = useRef<Map<string, number>>(new Map());
  const flushingQueueRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<MessageRecord[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const stickerFileInputRef = useRef<HTMLInputElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const isGroup = conversation.conversation_type === 'group';
  const chatTitle = isGroup
    ? conversation.group?.name || conversation.title || 'Group Chat'
    : conversation.other_user?.full_name || 'Student';

  const isOtherOnline = useMemo(
    () =>
      Boolean(
        !isGroup &&
          conversation.other_user &&
          (conversation.other_user.is_online || onlineUserIds?.has(conversation.other_user.id))
      ),
    [conversation.other_user, isGroup, onlineUserIds]
  );

  const markVoicePlayed = useCallback((messageId: string) => {
    setPlayedVoiceIds((prev) => {
      if (prev.has(messageId)) return prev;
      const next = new Set(prev);
      next.add(messageId);
      try {
        localStorage.setItem('zacast_voice_played_v1', JSON.stringify(Array.from(next).slice(-300)));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const stopAllAiReading = useCallback(() => {
    readerSessionRef.current += 1;
    stopZacastSpeech();
    setChatReaderActive(false);
    setSpeakingMsgId(null);
  }, []);

  const speakSingleMessage = useCallback(
    (msg: MessageRecord) => {
      if (speakingMsgId === msg.id && !chatReaderActive) {
        stopAllAiReading();
        return;
      }
      const narration = buildSingleMessageNarration(msg, currentUser.id, chatTitle);
      if (!narration) {
        setErrorMsg('No readable content in this message.');
        return;
      }
      readerSessionRef.current += 1;
      const sid = readerSessionRef.current;
      setErrorMsg(null);
      setChatReaderActive(false);
      setVoicePickerOpen(true);
      setSpeakingMsgId(msg.id);
      void playZacastSpeech(narration.spokenText, selectedAiVoice)
        .catch(() => {
          // Ignore playback interruptions
        })
        .finally(() => {
          if (readerSessionRef.current === sid) {
            setSpeakingMsgId(null);
          }
        });
    },
    [chatReaderActive, chatTitle, currentUser.id, selectedAiVoice, speakingMsgId, stopAllAiReading]
  );

  const startChatReader = useCallback(
    async (startIdx = 0, overrideVoice?: AIVoicePreset) => {
      const voiceToUse = overrideVoice ?? selectedAiVoice;
      const segments = buildChatNarrationSegments(messages, currentUser.id, chatTitle);
      if (segments.length === 0) {
        setErrorMsg('No readable messages in this chat yet.');
        return;
      }
      const clampedStart = Math.max(0, Math.min(startIdx, segments.length - 1));
      readerSessionRef.current += 1;
      const sessionId = readerSessionRef.current;

      setErrorMsg(null);
      setVoicePickerOpen(true);
      setChatReaderActive(true);
      setChatReaderTotal(segments.length);

      try {
        for (let idx = clampedStart; idx < segments.length; idx++) {
          if (readerSessionRef.current !== sessionId) return;
          const seg = segments[idx];
          setChatReaderIndex(idx);
          setChatReaderSender(seg.senderLabel);
          setSpeakingMsgId(seg.messageId);
          if (idx + 1 < segments.length) {
            prefetchZacastSpeech(segments[idx + 1].spokenText, voiceToUse);
          }
          await playZacastSpeech(seg.spokenText, voiceToUse);
        }
      } catch {
        // Gracefully finish if audio playback fails or is interrupted
      } finally {
        if (readerSessionRef.current === sessionId) {
          setChatReaderActive(false);
          setSpeakingMsgId(null);
        }
      }
    },
    [chatTitle, currentUser.id, messages, selectedAiVoice]
  );

  const startChatReaderFromMessage = useCallback(
    (msg: MessageRecord) => {
      const segments = buildChatNarrationSegments(messages, currentUser.id, chatTitle);
      const foundIdx = segments.findIndex((s) => s.messageId === msg.id);
      if (foundIdx >= 0) {
        void startChatReader(foundIdx);
      } else {
        speakSingleMessage(msg);
      }
    },
    [chatTitle, currentUser.id, messages, speakSingleMessage, startChatReader]
  );

  const handleSelectAiVoice = useCallback(
    (voice: AIVoicePreset) => {
      setSelectedAiVoice(voice);
      saveAIVoice(currentUser.id, voice);
      setVoiceMenuOpen(false);
      if (chatReaderActive) {
        void startChatReader(chatReaderIndex, voice);
      }
    },
    [chatReaderActive, chatReaderIndex, currentUser.id, startChatReader]
  );

  useEffect(() => {
    setSelectedAiVoice(loadSavedAIVoice(currentUser.id));
  }, [currentUser.id]);

  useEffect(() => {
    return () => {
      setVoiceMenuOpen(false);
      stopAllAiReading();
    };
  }, [conversation.id, stopAllAiReading]);

  const isGroupAdmin = useMemo(
    () =>
      Boolean(
        isGroup &&
          (conversation.group?.my_group_role === 'leader' ||
            conversation.member_state?.member_role === 'owner' ||
            conversation.member_state?.member_role === 'moderator')
      ),
    [isGroup, conversation.group?.my_group_role, conversation.member_state?.member_role]
  );

  const canPost = useMemo(() => {
    if (!isGroup || !conversation.group?.is_announcement_group) return true;
    if (globalRole === 'super_admin' || globalRole === 'admin') return true;
    return isGroupAdmin;
  }, [isGroup, conversation.group?.is_announcement_group, globalRole, isGroupAdmin]);

  const canPinOrModerate = useMemo(() => {
    if (globalRole === 'super_admin' || globalRole === 'admin') return true;
    return isGroupAdmin;
  }, [globalRole, isGroupAdmin]);

  const canAnnounceLecture = useMemo(
    () =>
      globalRole === 'super_admin' ||
      globalRole === 'admin' ||
      Boolean(currentUser.is_lecturer) ||
      Boolean(conversation.group?.is_announcement_group && isGroupAdmin),
    [globalRole, currentUser.is_lecturer, conversation.group?.is_announcement_group, isGroupAdmin]
  );

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const refreshConvTimerRef = useRef<number | null>(null);
  const debouncedRefreshConversations = useCallback(() => {
    if (refreshConvTimerRef.current) window.clearTimeout(refreshConvTimerRef.current);
    refreshConvTimerRef.current = window.setTimeout(() => {
      onRefreshConversations();
    }, 120);
  }, [onRefreshConversations]);

  useEffect(() => {
    setDisappearingSeconds(conversation.disappearing_seconds ?? null);
    setScheduledItems(loadScheduledMessages(currentUser.id, conversation.id));
    setChatLocked(isChatLocked(currentUser.id, conversation.id));
    setStarredIdSet(new Set(loadStarredMessages(currentUser.id).map((s) => s.id)));
  }, [conversation.id, conversation.disappearing_seconds, currentUser.id]);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      clearInterval(t);
      stopZacastSpeech();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (refreshConvTimerRef.current) {
        window.clearTimeout(refreshConvTimerRef.current);
        refreshConvTimerRef.current = null;
      }
      typingTimeoutsRef.current.forEach((timerId) => window.clearTimeout(timerId));
      typingTimeoutsRef.current.clear();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null;
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore recorder stop errors during unmount
        }
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
    };
  }, []);

  // Load mentionable chat participants (group members or DM peer)
  useEffect(() => {
    let active = true;
    void (async () => {
      if (isGroup && conversation.group?.id) {
        const { data } = await supabase
          .from('group_members')
          .select('profile:profiles(*)')
          .eq('group_id', conversation.group.id)
          .limit(200);
        if (!active) return;
        const rows = ((data || []) as unknown as Array<{ profile?: Profile }>)
          .map((r) => r.profile)
          .filter((p): p is Profile => Boolean(p && p.id !== currentUser.id));
        setMentionCandidates(rows);
      } else if (!isGroup && conversation.other_user) {
        setMentionCandidates([conversation.other_user]);
      } else {
        setMentionCandidates([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [isGroup, conversation.group?.id, conversation.other_user, currentUser.id]);

  const mentionNames = useMemo(
    () => mentionCandidates.map((m) => m.full_name).filter(Boolean),
    [mentionCandidates]
  );

  const groupOnlineCount = useMemo(() => {
    if (!isGroup) return 0;
    let count = isOnline ? 1 : 0;
    for (const member of mentionCandidates) {
      if (member.is_online || onlineUserIds?.has(member.id)) count += 1;
    }
    return count;
  }, [isGroup, isOnline, mentionCandidates, onlineUserIds]);

  const filteredMentionOptions = useMemo(() => {
    if (!mentionTrigger) return [];
    const q = mentionTrigger.query.toLowerCase();
    const list = mentionCandidates.filter(
      (p) =>
        p.full_name.toLowerCase().includes(q) ||
        (p.admission_number || '').toLowerCase().includes(q)
    );
    return list.slice(0, 7);
  }, [mentionCandidates, mentionTrigger]);

  const resolveAttachmentUrls = useCallback(async (msgs: MessageRecord[]) => {
    const paths: string[] = [];
    const instantCached: Record<string, string> = {};

    for (const m of msgs) {
      for (const att of m.attachments || []) {
        if (!att.storage_path) continue;
        if (att.signed_url) {
          instantCached[att.storage_path] = att.signed_url;
          continue;
        }
        const cached = getCachedSignedUrl('chat-media', att.storage_path);
        if (cached) instantCached[att.storage_path] = cached;
        else if (!paths.includes(att.storage_path)) paths.push(att.storage_path);
      }
    }

    if (Object.keys(instantCached).length > 0) {
      setSignedUrls((prev) => ({ ...prev, ...instantCached }));
    }
    if (paths.length === 0) return;

    const resolved = await batchSignStorageUrls('chat-media', paths, 7200);
    if (Object.keys(resolved).length > 0) {
      setSignedUrls((prev) => ({ ...prev, ...resolved }));
    }
  }, []);

  useEffect(() => {
    localClearedAtRef.current = getEffectiveClearedAt(
      conversation.member_state?.cleared_at,
      conversation.id,
      currentUser.id
    );
  }, [conversation.id, conversation.member_state?.cleared_at, currentUser.id]);

  const loadMessages = useCallback(
    async (beforeIso?: string) => {
      const effectiveClearedAt = getEffectiveClearedAt(
        conversation.member_state?.cleared_at,
        conversation.id,
        currentUser.id
      );
      localClearedAtRef.current = effectiveClearedAt;

      const buildQueuedForChat = (): MessageRecord[] =>
        loadQueuedMessages()
          .filter(
            (q) =>
              q.conversationId === conversation.id &&
              (!effectiveClearedAt || q.createdAt > effectiveClearedAt)
          )
          .map<MessageRecord>((q) => ({
            id: q.clientMsgId,
            conversation_id: q.conversationId,
            sender_id: q.senderId,
            message_type: 'text',
            body: q.body,
            reply_to_message_id: q.replyToMessageId,
            forwarded_from_message_id: null,
            is_edited: false,
            edited_at: null,
            is_deleted_for_everyone: false,
            deleted_at: null,
            client_msg_id: q.clientMsgId,
            created_at: q.createdAt,
            sender: currentUser,
            local_status: q.status,
          }));

      const cachedMsgs = !beforeIso
        ? loadCachedChatMessages(conversation.id).filter(
            (m) => !effectiveClearedAt || m.created_at > effectiveClearedAt
          )
        : [];
      const queuedMsgs = !beforeIso ? buildQueuedForChat() : [];
      if (!beforeIso) {
        if (cachedMsgs.length > 0 || queuedMsgs.length > 0) {
          setMessages([...cachedMsgs, ...queuedMsgs]);
          setLoading(false);
        } else {
          setMessages([]);
          setLoading(true);
        }
      } else {
        setLoadingOlder(true);
      }
      setErrorMsg(null);

      const deviceOffline =
        !isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false);
      if (deviceOffline) {
        if (!beforeIso) {
          setMessages([...cachedMsgs, ...queuedMsgs]);
          setHasMore(false);
        }
        setLoading(false);
        setLoadingOlder(false);
        return;
      }

      try {
        let query = supabase
          .from('messages')
          .select(
            `*,
             sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number),
             attachments:message_attachments(*),
             reactions:message_reactions(*),
             receipts:message_receipts(*)`
          )
          .eq('conversation_id', conversation.id)
          .order('created_at', { ascending: false })
          .limit(PAGE_SIZE);

        if (effectiveClearedAt) {
          query = query.gt('created_at', effectiveClearedAt);
        }
        if (beforeIso) {
          query = query.lt('created_at', beforeIso);
        }

        const [{ data: msgData, error: msgErr }, { data: hiddenData }] = await Promise.all([
          query,
          supabase
            .from('message_hidden_for')
            .select('message_id')
            .eq('user_id', currentUser.id),
        ]);

        if (msgErr) throw msgErr;

        const hiddenSet = new Set((hiddenData || []).map((h) => h.message_id));
        const fetched = ((msgData || []) as MessageRecord[])
          .filter((m) => !hiddenSet.has(m.id))
          .reverse();

        setHasMore((msgData || []).length === PAGE_SIZE);

        // Merge queued offline messages for this conversation
        const queued = buildQueuedForChat();

        if (!beforeIso) {
          const mergedRemote = mergeCachedAndRemoteMessages(
            cachedMsgs.filter((m) => !hiddenSet.has(m.id)),
            fetched
          );
          saveCachedChatMessages(conversation.id, mergedRemote);
          setMessages([...mergedRemote, ...queued]);
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'auto' }), 60);
        } else {
          setMessages((prev) => {
            const combined = [...fetched, ...prev];
            saveCachedChatMessages(
              conversation.id,
              combined.filter((m) => !m.local_status)
            );
            return combined;
          });
        }

        await resolveAttachmentUrls(fetched);

        // Mark incoming unread messages as read
        const unreadIncomingIds = fetched
          .filter(
            (m) =>
              m.sender_id !== currentUser.id &&
              !m.receipts?.some((r) => r.user_id === currentUser.id && r.read_at)
          )
          .map((m) => m.id);

        if (unreadIncomingIds.length > 0 && isOnline) {
          const nowIso = new Date().toISOString();
          await Promise.all([
            supabase.from('message_receipts').upsert(
              unreadIncomingIds.map((id) => ({
                message_id: id,
                user_id: currentUser.id,
                delivered_at: nowIso,
                read_at: nowIso,
              })),
              { onConflict: 'message_id,user_id' }
            ),
            supabase
              .from('notifications')
              .update({ is_read: true, read_at: nowIso })
              .eq('recipient_id', currentUser.id)
              .eq('entity_id', conversation.id)
              .eq('is_read', false),
          ]);
          debouncedRefreshConversations();
        }
      } catch (err) {
        const offlineFallback =
          !isOnline ||
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          isNetworkConnectivityError(err);
        if (!beforeIso && (cachedMsgs.length > 0 || queuedMsgs.length > 0 || offlineFallback)) {
          setMessages([...cachedMsgs, ...buildQueuedForChat()]);
          setErrorMsg(null);
        } else {
          setErrorMsg(extractSupabaseErrorMessage(err, 'Failed to load messages.'));
        }
      } finally {
        setLoading(false);
        setLoadingOlder(false);
      }
    },
    [
      conversation.id,
      conversation.member_state?.cleared_at,
      currentUser,
      debouncedRefreshConversations,
      isOnline,
      resolveAttachmentUrls,
    ]
  );

  // Flush queued messages when back online
  const flushOfflineQueue = useCallback(async () => {
    if (!isOnline || flushingQueueRef.current) return;
    flushingQueueRef.current = true;
    try {
      const queued = loadQueuedMessages().filter((q) => q.conversationId === conversation.id);
      for (const q of queued) {
        updateQueuedMessageStatus(q.clientMsgId, 'sending');
        const { error } = await supabase.from('messages').insert({
          conversation_id: q.conversationId,
          sender_id: q.senderId,
          message_type: 'text',
          body: q.body,
          reply_to_message_id: q.replyToMessageId,
          client_msg_id: q.clientMsgId,
        });
        if (!error || error.code === '23505') {
          removeQueuedMessage(q.clientMsgId);
        } else {
          updateQueuedMessageStatus(q.clientMsgId, 'failed', error.message);
        }
      }
      if (queued.length > 0) {
        void loadMessages();
        onRefreshConversations();
      }
    } finally {
      flushingQueueRef.current = false;
    }
  }, [conversation.id, isOnline, loadMessages, onRefreshConversations]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    if (!loading) {
      const cutoff = localClearedAtRef.current;
      saveCachedChatMessages(
        conversation.id,
        messages.filter((m) => !m.local_status && (!cutoff || m.created_at > cutoff))
      );
    }
  }, [conversation.id, loading, messages]);

  useEffect(() => {
    if (isOnline) {
      void flushOfflineQueue();
    }
  }, [isOnline, flushOfflineQueue]);

  // Incremental Realtime messages (dual-lane: instant Broadcast + postgres_changes),
  // scoped reactions/receipts, and typing indicator
  useEffect(() => {
    const mergeIncomingMessage = (incoming: MessageRecord) => {
      if (localClearedAtRef.current && incoming.created_at <= localClearedAtRef.current) {
        return;
      }
      setMessages((prev) => {
        const idx = prev.findIndex(
          (m) =>
            m.id === incoming.id ||
            (incoming.client_msg_id &&
              (m.client_msg_id === incoming.client_msg_id || m.id === incoming.client_msg_id))
        );
        if (idx >= 0) {
          const existing = prev[idx];
          const copy = [...prev];
          copy[idx] = {
            ...existing,
            ...incoming,
            sender: incoming.sender || existing.sender,
            attachments:
              incoming.attachments && incoming.attachments.length > 0
                ? incoming.attachments
                : existing.attachments || [],
            reactions:
              incoming.reactions && incoming.reactions.length > 0
                ? incoming.reactions
                : existing.reactions || [],
            receipts:
              incoming.receipts && incoming.receipts.length > 0
                ? incoming.receipts
                : existing.receipts || [],
            local_status: undefined,
          };
          return copy;
        }
        return [...prev, incoming];
      });
    };

    const acknowledgeIncoming = (msgId: string, senderId: string) => {
      if (senderId === currentUser.id || !isOnline || msgId.startsWith('temp-')) return;
      const nowIso = new Date().toISOString();
      void supabase.from('message_receipts').upsert(
        {
          message_id: msgId,
          user_id: currentUser.id,
          delivered_at: nowIso,
          read_at: nowIso,
        },
        { onConflict: 'message_id,user_id' }
      );
      void supabase
        .from('notifications')
        .update({ is_read: true, read_at: nowIso })
        .eq('recipient_id', currentUser.id)
        .eq('entity_id', conversation.id)
        .eq('is_read', false);
    };

    const resolveKnownSender = (senderId: string): Profile | undefined => {
      if (senderId === currentUser.id) return currentUser;
      if (conversation.other_user?.id === senderId) return conversation.other_user;
      return mentionCandidates.find((p) => p.id === senderId);
    };

    const channel = supabase
      .channel(`chat:${conversation.id}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'new-message' }, ({ payload }) => {
        const incoming = payload as MessageRecord | undefined;
        if (!incoming?.id || incoming.conversation_id !== conversation.id) return;
        mergeIncomingMessage(incoming);
        if (incoming.attachments && incoming.attachments.length > 0) {
          void resolveAttachmentUrls([incoming]);
        }
        acknowledgeIncoming(incoming.id, incoming.sender_id);
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);
        debouncedRefreshConversations();
      })
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversation.id}` },
        async (payload) => {
          const inserted = payload.new as Partial<MessageRecord> & {
            id?: string;
            client_msg_id?: string | null;
            sender_id?: string;
            created_at?: string;
          };
          if (!inserted?.id || !inserted.sender_id) return;
          if (
            localClearedAtRef.current &&
            inserted.created_at &&
            inserted.created_at <= localClearedAtRef.current
          ) {
            return;
          }

          // Fast path: render text messages IMMEDIATELY without waiting for a SELECT roundtrip
          const cachedSender = resolveKnownSender(inserted.sender_id);
          const isFastText =
            (inserted.message_type === 'text' || !inserted.message_type) &&
            typeof inserted.body === 'string';

          const alreadyPresent = messagesRef.current.some(
            (m) =>
              m.id === inserted.id ||
              (inserted.client_msg_id &&
                (m.client_msg_id === inserted.client_msg_id || m.id === inserted.client_msg_id))
          );

          if (isFastText && !alreadyPresent) {
            const fastMsg: MessageRecord = {
              id: inserted.id,
              conversation_id: conversation.id,
              sender_id: inserted.sender_id,
              message_type: 'text',
              body: inserted.body || '',
              reply_to_message_id: inserted.reply_to_message_id || null,
              forwarded_from_message_id: inserted.forwarded_from_message_id || null,
              is_edited: Boolean(inserted.is_edited),
              edited_at: inserted.edited_at || null,
              is_deleted_for_everyone: Boolean(inserted.is_deleted_for_everyone),
              deleted_at: inserted.deleted_at || null,
              client_msg_id: inserted.client_msg_id || null,
              expires_at: inserted.expires_at || null,
              created_at: inserted.created_at || new Date().toISOString(),
              sender: cachedSender,
              attachments: [],
              reactions: [],
              receipts: [],
            };
            mergeIncomingMessage(fastMsg);
            acknowledgeIncoming(fastMsg.id, fastMsg.sender_id);
            setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);
            debouncedRefreshConversations();
            // Skip extra SELECT completely if we already know the sender!
            if (cachedSender) return;
          } else if (isFastText && alreadyPresent) {
            // Already delivered via instant Broadcast or optimistic send — no redundant query needed!
            acknowledgeIncoming(inserted.id, inserted.sender_id);
            debouncedRefreshConversations();
            return;
          }

          // Background hydrate for attachments or unknown sender profiles
          const { data: fullMsg } = await supabase
            .from('messages')
            .select(
              `*,
               sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number),
               attachments:message_attachments(*),
               reactions:message_reactions(*),
               receipts:message_receipts(*)`
            )
            .eq('id', inserted.id)
            .maybeSingle();

          if (fullMsg) {
            const msgRecord = fullMsg as MessageRecord;
            mergeIncomingMessage(msgRecord);
            if (msgRecord.attachments && msgRecord.attachments.length > 0) {
              void resolveAttachmentUrls([msgRecord]);
            }
            acknowledgeIncoming(msgRecord.id, msgRecord.sender_id);
            setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);
          }
          debouncedRefreshConversations();
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversation.id}` },
        (payload) => {
          const updated = payload.new as Partial<MessageRecord> & { id?: string };
          if (!updated?.id) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === updated.id
                ? {
                    ...m,
                    body: updated.body !== undefined ? updated.body : m.body,
                    is_edited: updated.is_edited ?? m.is_edited,
                    edited_at: updated.edited_at ?? m.edited_at,
                    is_deleted_for_everyone: updated.is_deleted_for_everyone ?? m.is_deleted_for_everyone,
                    deleted_at: updated.deleted_at ?? m.deleted_at,
                  }
                : m
            )
          );
          debouncedRefreshConversations();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'message_reactions' },
        async (payload) => {
          const row = (payload.new || payload.old) as { message_id?: string } | undefined;
          const msgId = row?.message_id;
          // Ignore reactions belonging to other conversations to prevent wasted queries
          if (!msgId || !messagesRef.current.some((m) => m.id === msgId)) return;
          const { data: reactions } = await supabase
            .from('message_reactions')
            .select('*')
            .eq('message_id', msgId);
          setMessages((prev) =>
            prev.map((m) => (m.id === msgId ? { ...m, reactions: reactions || [] } : m))
          );
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'message_receipts' },
        (payload) => {
          const receipt = payload.new as {
            id?: string;
            message_id?: string;
            user_id?: string;
            delivered_at?: string | null;
            read_at?: string | null;
          };
          if (!receipt?.message_id || !receipt?.user_id) return;
          if (!messagesRef.current.some((m) => m.id === receipt.message_id)) return;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== receipt.message_id) return m;
              const existing = m.receipts || [];
              const idx = existing.findIndex((r) => r.user_id === receipt.user_id);
              const nextReceipt = {
                id: receipt.id || `${receipt.message_id}:${receipt.user_id}`,
                message_id: receipt.message_id!,
                user_id: receipt.user_id!,
                delivered_at: receipt.delivered_at ?? null,
                read_at: receipt.read_at ?? null,
              };
              const nextReceipts =
                idx >= 0
                  ? existing.map((r, i) => (i === idx ? nextReceipt : r))
                  : [...existing, nextReceipt];
              return { ...m, receipts: nextReceipts };
            })
          );
        }
      )
      .on('broadcast', { event: 'typing' }, (payload) => {
        const name = payload.payload?.name as string;
        const userId = payload.payload?.userId as string;
        if (!userId || userId === currentUser.id) return;
        setTypingUsers((prev) => (prev.includes(name) ? prev : [...prev, name]));
        const prevTimer = typingTimeoutsRef.current.get(userId);
        if (prevTimer) window.clearTimeout(prevTimer);
        const timerId = window.setTimeout(() => {
          setTypingUsers((prev) => prev.filter((n) => n !== name));
          typingTimeoutsRef.current.delete(userId);
        }, 2600);
        typingTimeoutsRef.current.set(userId, timerId);
      })
      .subscribe();

    typingChannelRef.current = channel;

    return () => {
      typingTimeoutsRef.current.forEach((timerId) => window.clearTimeout(timerId));
      typingTimeoutsRef.current.clear();
      setTypingUsers([]);
      void supabase.removeChannel(channel);
      typingChannelRef.current = null;
    };
  }, [
    conversation.id,
    conversation.other_user,
    currentUser,
    debouncedRefreshConversations,
    isOnline,
    mentionCandidates,
    resolveAttachmentUrls,
  ]);

  const autoResizeComposer = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, []);

  useEffect(() => {
    autoResizeComposer(composerTextareaRef.current);
  }, [composerText, autoResizeComposer]);

  const emitTyping = () => {
    if (!typingChannelRef.current || !isOnline) return;
    void typingChannelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUser.id, name: currentUser.full_name },
    });
  };

  const dispatchTextMessage = useCallback(
    async (
      rawBody: string,
      opts?: { silent?: boolean; replyToId?: string | null }
    ) => {
      const encodedBody = encodeSilentBody(rawBody, Boolean(opts?.silent));
      if (!encodedBody || !canPost) return;

      const clientMsgId = crypto.randomUUID();
      const nowIso = new Date().toISOString();

      const optimisticMsg: MessageRecord = {
        id: clientMsgId,
        conversation_id: conversation.id,
        sender_id: currentUser.id,
        message_type: 'text',
        body: encodedBody,
        reply_to_message_id: opts?.replyToId || null,
        forwarded_from_message_id: null,
        is_edited: false,
        edited_at: null,
        is_deleted_for_everyone: false,
        deleted_at: null,
        client_msg_id: clientMsgId,
        created_at: nowIso,
        sender: currentUser,
        reactions: [],
        receipts: [],
        local_status: isOnline ? 'sending' : 'pending',
      };

      setMessages((prev) => [...prev, optimisticMsg]);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);

      if (!isOnline) {
        enqueueOutgoingMessage({
          clientMsgId,
          conversationId: conversation.id,
          senderId: currentUser.id,
          body: encodedBody,
          replyToMessageId: opts?.replyToId || null,
          createdAt: nowIso,
        });
        return;
      }

      try {
        const expiresAtIso =
          disappearingSeconds && disappearingSeconds > 0
            ? new Date(Date.now() + disappearingSeconds * 1000).toISOString()
            : null;

        let insRes = await supabase
          .from('messages')
          .insert({
            conversation_id: conversation.id,
            sender_id: currentUser.id,
            message_type: 'text',
            body: encodedBody,
            reply_to_message_id: opts?.replyToId || null,
            client_msg_id: clientMsgId,
            ...(expiresAtIso ? { expires_at: expiresAtIso } : {}),
          })
          .select(
            `*,
             sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number)`
          )
          .single();

        if (insRes.error && /expires_at/i.test(insRes.error.message)) {
          insRes = await supabase
            .from('messages')
            .insert({
              conversation_id: conversation.id,
              sender_id: currentUser.id,
              message_type: 'text',
              body: encodedBody,
              reply_to_message_id: opts?.replyToId || null,
              client_msg_id: clientMsgId,
            })
            .select(
              `*,
               sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number)`
            )
            .single();
        }

        if (insRes.error) throw insRes.error;
        const insertedRow = insRes.data;

        if (insertedRow) {
          const realMsg: MessageRecord = {
            ...(insertedRow as MessageRecord),
            attachments: [],
            reactions: [],
            receipts: [],
          };
          setMessages((prev) =>
            prev.map((m) =>
              m.id === clientMsgId || m.client_msg_id === clientMsgId ? realMsg : m
            )
          );
          // Instant peer delivery over WebSocket Broadcast (<50ms, skips extra SELECT roundtrip)
          if (typingChannelRef.current) {
            void typingChannelRef.current.send({
              type: 'broadcast',
              event: 'new-message',
              payload: realMsg,
            });
          }
        }

        // Skip loud push notifications if Silent Send was enabled
        if (!opts?.silent) {
          const cleanPreview = parseSilentBody(encodedBody).displayBody;
          const mentionedIds = extractMentionedIds(cleanPreview, mentionCandidates).filter(
            (id) => id !== currentUser.id
          );
          if (mentionedIds.length > 0) {
            const notifDeptId = isGroup
              ? conversation.group?.department_id ?? null
              : currentUser.department_id && currentUser.department_id !== 'default-cs'
                ? currentUser.department_id
                : null;
            const notifLevel = isGroup
              ? conversation.group?.programme_level || currentUser.programme_level || 'ND 2'
              : currentUser.programme_level || 'ND 2';
            void supabase.from('notifications').insert(
              mentionedIds.map((rid) => ({
                recipient_id: rid,
                actor_id: currentUser.id,
                notification_type: 'mention',
                title: `${currentUser.full_name} mentioned you${isGroup ? ` in ${chatTitle}` : ''}`,
                body: formatMessagePreview(cleanPreview).slice(0, 140),
                entity_type: 'conversation',
                entity_id: conversation.id,
                department_id: notifDeptId,
                programme_level: notifLevel,
              }))
            );
            void triggerRemotePush({
              recipientIds: mentionedIds,
              title: `${currentUser.full_name} mentioned you`,
              body: formatMessagePreview(cleanPreview).slice(0, 120),
              url: `/?chat=${conversation.id}`,
              notificationType: 'mention',
              tag: `mention-${conversation.id}`,
            });
          } else if (!isGroup && conversation.other_user) {
            void triggerRemotePush({
              recipientIds: [conversation.other_user.id],
              title: currentUser.full_name,
              body: formatMessagePreview(cleanPreview).slice(0, 120),
              url: `/?chat=${conversation.id}`,
              notificationType: 'message',
              tag: `chat-${conversation.id}`,
            });
          }
        }
        debouncedRefreshConversations();
      } catch (err) {
        enqueueOutgoingMessage({
          clientMsgId,
          conversationId: conversation.id,
          senderId: currentUser.id,
          body: encodedBody,
          replyToMessageId: opts?.replyToId || null,
          createdAt: nowIso,
        });
        const nextQueueStatus =
          !isOnline || (typeof navigator !== 'undefined' && !navigator.onLine) || isNetworkConnectivityError(err)
            ? 'pending'
            : 'failed';
        updateQueuedMessageStatus(
          clientMsgId,
          nextQueueStatus,
          err instanceof Error ? err.message : 'Send failed'
        );
        setMessages((prev) =>
          prev.map((m) => (m.id === clientMsgId ? { ...m, local_status: nextQueueStatus } : m))
        );
      }
    },
    [
      canPost,
      chatTitle,
      conversation.group?.department_id,
      conversation.group?.programme_level,
      conversation.id,
      conversation.other_user,
      currentUser,
      debouncedRefreshConversations,
      disappearingSeconds,
      isGroup,
      isOnline,
      mentionCandidates,
    ]
  );

  // Scheduled messages automatic dispatcher
  useEffect(() => {
    const flushDue = () => {
      const due = getDueScheduledMessages(currentUser.id).filter(
        (m) => m.conversationId === conversation.id
      );
      if (due.length === 0) return;
      for (const item of due) {
        removeScheduledMessage(currentUser.id, item.id);
        void dispatchTextMessage(item.body, {
          silent: item.silent,
          replyToId: item.replyToMessageId,
        });
      }
      setScheduledItems(loadScheduledMessages(currentUser.id, conversation.id));
    };
    flushDue();
    const timer = window.setInterval(flushDue, 5000);
    return () => window.clearInterval(timer);
  }, [conversation.id, currentUser.id, dispatchTextMessage]);

  const handleSendText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = composerText.trim();
    if (!trimmed || !canPost) return;

    if (editingMsg) {
      const targetId = editingMsg.id;
      const wasSilent = parseSilentBody(editingMsg.body).isSilent;
      const editedBody = encodeSilentBody(trimmed, wasSilent);
      const editedAt = new Date().toISOString();
      setEditingMsg(null);
      setComposerText('');
      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetId ? { ...m, body: editedBody, is_edited: true, edited_at: editedAt } : m
        )
      );
      const { error } = await supabase
        .from('messages')
        .update({ body: editedBody, is_edited: true, edited_at: editedAt })
        .eq('id', targetId);
      if (error) {
        setErrorMsg(error.message);
        void loadMessages();
      } else {
        debouncedRefreshConversations();
      }
      return;
    }

    setComposerText('');
    const currentReply = replyTo;
    const isSilent = silentMode;
    setReplyTo(null);
    setShowEmojiPicker(false);
    setQuickRepliesOpen(false);
    setSilentMode(false);

    await dispatchTextMessage(trimmed, {
      silent: isSilent,
      replyToId: currentReply?.id || null,
    });
  };

  const handleScheduleSend = (sendAtDate: Date) => {
    const trimmed = composerText.trim();
    if (!trimmed) {
      setErrorMsg('Type a message first before scheduling it.');
      setScheduleModalOpen(false);
      return;
    }
    addScheduledMessage({
      userId: currentUser.id,
      conversationId: conversation.id,
      body: trimmed,
      sendAt: sendAtDate.toISOString(),
      silent: silentMode,
      replyToMessageId: replyTo?.id || null,
    });
    setScheduledItems(loadScheduledMessages(currentUser.id, conversation.id));
    setComposerText('');
    setReplyTo(null);
    setSilentMode(false);
    setScheduleModalOpen(false);
  };

  const handleSendPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canPost) return;
    let encodedBody = '';
    try {
      encodedBody = encodePollPayload({
        question: pollQuestion,
        options: pollOptions,
        allowMultiple: pollAllowMultiple,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid poll details.');
      return;
    }

    const clientMsgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const questionPreview = pollQuestion.trim();
    setPollModalOpen(false);
    setPollQuestion('');
    setPollOptions(['', '']);
    setPollAllowMultiple(true);
    setShowAttachMenu(false);

    const optimisticMsg: MessageRecord = {
      id: clientMsgId,
      conversation_id: conversation.id,
      sender_id: currentUser.id,
      message_type: 'text',
      body: encodedBody,
      reply_to_message_id: null,
      forwarded_from_message_id: null,
      is_edited: false,
      edited_at: null,
      is_deleted_for_everyone: false,
      deleted_at: null,
      client_msg_id: clientMsgId,
      created_at: nowIso,
      sender: currentUser,
      reactions: [],
      receipts: [],
      local_status: isOnline ? 'sending' : 'pending',
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);

    if (!isOnline) {
      enqueueOutgoingMessage({
        clientMsgId,
        conversationId: conversation.id,
        senderId: currentUser.id,
        body: encodedBody,
        replyToMessageId: null,
        createdAt: nowIso,
      });
      return;
    }

    try {
      const { data: insertedRow, error } = await supabase
        .from('messages')
        .insert({
          conversation_id: conversation.id,
          sender_id: currentUser.id,
          message_type: 'text',
          body: encodedBody,
          client_msg_id: clientMsgId,
        })
        .select('*, sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number)')
        .single();
      if (error) throw error;

      if (insertedRow) {
        const realMsg: MessageRecord = {
          ...(insertedRow as MessageRecord),
          attachments: [],
          reactions: [],
          receipts: [],
        };
        setMessages((prev) =>
          prev.map((m) =>
            m.id === clientMsgId || m.client_msg_id === clientMsgId ? realMsg : m
          )
        );
      }

      if (!isGroup && conversation.other_user) {
        void triggerRemotePush({
          recipientIds: [conversation.other_user.id],
          title: currentUser.full_name,
          body: `Poll: ${questionPreview}`.slice(0, 120),
          url: `/?chat=${conversation.id}`,
          notificationType: 'message',
          tag: `chat-${conversation.id}`,
        });
      }
      debouncedRefreshConversations();
    } catch (err) {
      enqueueOutgoingMessage({
        clientMsgId,
        conversationId: conversation.id,
        senderId: currentUser.id,
        body: encodedBody,
        replyToMessageId: null,
        createdAt: nowIso,
      });
      updateQueuedMessageStatus(clientMsgId, 'failed', err instanceof Error ? err.message : 'Poll send failed');
      setMessages((prev) =>
        prev.map((m) => (m.id === clientMsgId ? { ...m, local_status: 'failed' } : m))
      );
    }
  };

  const handleSendLectureAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canPost || !canAnnounceLecture) return;

    const validLectures = lectureSlots.filter(
      (l) => l.courseCode.trim() && l.courseTitle.trim() && l.lecturer.trim() && l.time.trim() && l.venue.trim()
    );
    if (validLectures.length === 0) {
      setErrorMsg('Please fill all 5 lecture fields before sending.');
      return;
    }

    const formattedBody = buildLectureAnnouncementMessage({
      lectures: validLectures,
      announcedBy: announcedBy.trim() || currentUser.full_name,
    });

    if (editingAnnouncementMsg) {
      const targetId = editingAnnouncementMsg.id;
      const editedAt = new Date().toISOString();
      setEditingAnnouncementMsg(null);
      setLectureModalOpen(false);
      setLectureSlots([{ courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' }]);
      setShowAttachMenu(false);

      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetId
            ? { ...m, body: formattedBody, is_edited: true, edited_at: editedAt }
            : m
        )
      );

      const { error } = await supabase
        .from('messages')
        .update({ body: formattedBody, is_edited: true, edited_at: editedAt })
        .eq('id', targetId);
      if (error) {
        setErrorMsg(extractSupabaseErrorMessage(error, 'Could not save announcement update.'));
        void loadMessages();
      } else {
        debouncedRefreshConversations();
      }
      return;
    }

    const clientMsgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    setLectureModalOpen(false);
    setLectureSlots([{ courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' }]);
    setShowAttachMenu(false);

    const optimisticMsg: MessageRecord = {
      id: clientMsgId,
      conversation_id: conversation.id,
      sender_id: currentUser.id,
      message_type: 'text',
      body: formattedBody,
      reply_to_message_id: null,
      forwarded_from_message_id: null,
      is_edited: false,
      edited_at: null,
      is_deleted_for_everyone: false,
      deleted_at: null,
      client_msg_id: clientMsgId,
      created_at: nowIso,
      sender: currentUser,
      reactions: [],
      receipts: [],
      local_status: isOnline ? 'sending' : 'pending',
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);

    if (!isOnline) {
      enqueueOutgoingMessage({
        clientMsgId,
        conversationId: conversation.id,
        senderId: currentUser.id,
        body: formattedBody,
        replyToMessageId: null,
        createdAt: nowIso,
      });
      return;
    }

    try {
      const { data: insertedRow, error } = await supabase
        .from('messages')
        .insert({
          conversation_id: conversation.id,
          sender_id: currentUser.id,
          message_type: 'text',
          body: formattedBody,
          client_msg_id: clientMsgId,
        })
        .select('*, sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number)')
        .single();
      if (error) throw error;

      if (insertedRow) {
        const realMsg: MessageRecord = {
          ...(insertedRow as MessageRecord),
          attachments: [],
          reactions: [],
          receipts: [],
        };
        setMessages((prev) =>
          prev.map((m) =>
            m.id === clientMsgId || m.client_msg_id === clientMsgId ? realMsg : m
          )
        );
      }

      if (!isGroup && conversation.other_user) {
        void triggerRemotePush({
          recipientIds: [conversation.other_user.id],
          title: `📢 ${LECTURE_ANNOUNCEMENT_HEADING}`,
          body: `${validLectures[0].courseCode} — ${validLectures[0].time} @ ${validLectures[0].venue}`,
          url: `/?chat=${conversation.id}`,
          notificationType: 'announcement',
          tag: `lecture-${conversation.id}`,
        });
      }
      debouncedRefreshConversations();
    } catch (err) {
      enqueueOutgoingMessage({
        clientMsgId,
        conversationId: conversation.id,
        senderId: currentUser.id,
        body: formattedBody,
        replyToMessageId: null,
        createdAt: nowIso,
      });
      updateQueuedMessageStatus(clientMsgId, 'failed', err instanceof Error ? err.message : 'Announcement send failed');
      setMessages((prev) =>
        prev.map((m) => (m.id === clientMsgId ? { ...m, local_status: 'failed' } : m))
      );
    }
  };

  const handleSendLinkCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canPost) return;
    let payload = '';
    try {
      payload = encodeLinkCardPayload({
        heading: linkHeading,
        url: linkUrl,
        note: linkNote,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Enter a valid link heading and URL.');
      return;
    }

    if (editingLinkMsg) {
      const targetId = editingLinkMsg.id;
      const editedAt = new Date().toISOString();
      setEditingLinkMsg(null);
      setLinkModalOpen(false);
      setLinkHeading('');
      setLinkUrl('');
      setLinkNote('');
      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetId ? { ...m, body: payload, is_edited: true, edited_at: editedAt } : m
        )
      );
      const { error } = await supabase
        .from('messages')
        .update({ body: payload, is_edited: true, edited_at: editedAt })
        .eq('id', targetId);
      if (error) {
        setErrorMsg(error.message);
        void loadMessages();
      } else {
        debouncedRefreshConversations();
      }
      return;
    }

    const currentReply = replyTo;
    setLinkModalOpen(false);
    setLinkHeading('');
    setLinkUrl('');
    setLinkNote('');
    setReplyTo(null);
    setShowAttachMenu(false);
    await dispatchTextMessage(payload, {
      silent: silentMode,
      replyToId: currentReply?.id || null,
    });
    setSilentMode(false);
  };

  const handleSendSticker = async (sticker: CatalogSticker | CustomStickerItem) => {
    if (!canPost) return;
    const payload = encodeStickerPayload({
      id: sticker.id,
      label: sticker.label,
      dataUrl: 'dataUrl' in sticker ? sticker.dataUrl : undefined,
    });
    const currentReply = replyTo;
    setReplyTo(null);
    setShowEmojiPicker(false);
    await dispatchTextMessage(payload, {
      silent: silentMode,
      replyToId: currentReply?.id || null,
    });
  };

  const handleSendGif = async (gif: CatalogGif) => {
    if (!canPost) return;
    const payload = encodeGifPayload({
      id: gif.id,
      label: gif.label,
    });
    const currentReply = replyTo;
    setReplyTo(null);
    setShowEmojiPicker(false);
    await dispatchTextMessage(payload, {
      silent: silentMode,
      replyToId: currentReply?.id || null,
    });
  };

  const handleSaveCustomSticker = async (sendImmediately: boolean) => {
    try {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, size, size);
      ctx.save();

      // Clip shape
      ctx.beginPath();
      if (stickerShape === 'circle') {
        ctx.arc(size / 2, size / 2, size / 2 - 8, 0, Math.PI * 2);
      } else {
        const radius = stickerShape === 'badge' ? 56 : 38;
        ctx.roundRect(8, 8, size - 16, size - 16, radius);
      }
      ctx.clip();

      if (stickerImageUrl) {
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            const scale = Math.max(size / img.width, size / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = stickerImageUrl;
        });
      } else {
        ctx.fillStyle = stickerBg;
        ctx.fillRect(0, 0, size, size);
        ctx.font = stickerText.trim() ? '118px sans-serif' : '142px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(stickerEmoji || '🎓', size / 2, stickerText.trim() ? size * 0.42 : size * 0.52);
      }

      if (stickerText.trim()) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, size - 60, size, 60);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 26px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(stickerText.trim().slice(0, 18), size / 2, size - 30);
      }

      ctx.restore();

      // White sticker border
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 8;
      ctx.beginPath();
      if (stickerShape === 'circle') {
        ctx.arc(size / 2, size / 2, size / 2 - 8, 0, Math.PI * 2);
      } else {
        const radius = stickerShape === 'badge' ? 56 : 38;
        ctx.roundRect(8, 8, size - 16, size - 16, radius);
      }
      ctx.stroke();

      const dataUrl = canvas.toDataURL('image/png');
      const updated = saveCustomSticker(currentUser.id, {
        label: stickerText.trim() || 'Custom Sticker',
        dataUrl,
      });
      setCustomStickers(updated);
      setCustomStickerModalOpen(false);
      setStickerText('');
      setStickerImageUrl(null);
      setComposerDrawerTab('sticker');

      if (sendImmediately && updated[0]) {
        await handleSendSticker(updated[0]);
      }
    } catch {
      setErrorMsg('Could not create custom sticker.');
    }
  };

  const handleUploadAttachment = async (rawFile: File, forcedType?: 'image' | 'video' | 'voice' | 'document') => {
    if (!isAllowedChatFile(rawFile)) {
      setErrorMsg('File exceeds the 50 MB limit.');
      return;
    }
    if (!isOnline) {
      setErrorMsg('Media uploads require an active internet connection.');
      return;
    }

    setShowAttachMenu(false);
    setErrorMsg(null);

    let msgType: MessageRecord['message_type'] = forcedType || 'document';
    if (!forcedType) {
      if (rawFile.type.startsWith('image/')) msgType = 'image';
      else if (rawFile.type.startsWith('video/')) msgType = 'video';
      else if (rawFile.type.startsWith('audio/')) msgType = 'audio';
    }

    const tempId = `temp-upload-${crypto.randomUUID()}`;
    const localPreviewUrl = URL.createObjectURL(rawFile);
    const currentReply = replyTo;
    setReplyTo(null);

    // Show optimistic media bubble immediately (does NOT lock composer so users can keep chatting)
    const optimisticMediaMsg: MessageRecord = {
      id: tempId,
      conversation_id: conversation.id,
      sender_id: currentUser.id,
      message_type: msgType,
      body: msgType === 'voice' ? 'Voice message' : rawFile.name,
      reply_to_message_id: currentReply?.id || null,
      forwarded_from_message_id: null,
      is_edited: false,
      edited_at: null,
      is_deleted_for_everyone: false,
      deleted_at: null,
      created_at: new Date().toISOString(),
      sender: currentUser,
      attachments: [
        {
          id: `${tempId}-att`,
          message_id: tempId,
          uploaded_by: currentUser.id,
          storage_path: tempId,
          file_name: rawFile.name,
          mime_type: rawFile.type || null,
          file_size_bytes: rawFile.size,
          signed_url: localPreviewUrl,
        },
      ],
      local_status: 'sending',
    };
    setSignedUrls((prev) => ({ ...prev, [tempId]: localPreviewUrl }));
    setMessages((prev) => [...prev, optimisticMediaMsg]);
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);

    let keepLocalUrl = false;
    try {
      const file = msgType === 'image' ? await compressImageForFastUpload(rawFile) : rawFile;
      const ext = file.name.split('.').pop() || 'bin';
      const storagePath = `${conversation.id}/${currentUser.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

      const { error: uploadErr } = await fastStorageUpload('chat-media', storagePath, file, {
        contentType: file.type || 'application/octet-stream',
        cacheControl: '86400',
      });
      if (uploadErr) throw uploadErr;

      const expiresAt = disappearingSeconds
        ? new Date(Date.now() + disappearingSeconds * 1000).toISOString()
        : null;

      const { data: insertedMsg, error: msgErr } = await supabase
        .from('messages')
        .insert({
          conversation_id: conversation.id,
          sender_id: currentUser.id,
          message_type: msgType,
          body: msgType === 'voice' ? 'Voice message' : file.name,
          reply_to_message_id: currentReply?.id || null,
          expires_at: expiresAt,
        })
        .select('*, sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number)')
        .single();

      if (msgErr || !insertedMsg) throw msgErr || new Error('Message creation failed');

      const { data: insertedAtt, error: attErr } = await supabase
        .from('message_attachments')
        .insert({
          message_id: insertedMsg.id,
          uploaded_by: currentUser.id,
          storage_path: storagePath,
          file_name: file.name,
          mime_type: file.type || null,
          file_size_bytes: file.size,
        })
        .select('*')
        .single();
      if (attErr) throw attErr;

      // Keep local preview URL active immediately (zero flash!) while caching signed URL in background
      keepLocalUrl = true;
      setSignedUrls((prev) => ({ ...prev, [storagePath]: localPreviewUrl }));

      const realMsg: MessageRecord = {
        ...(insertedMsg as MessageRecord),
        attachments: insertedAtt ? [insertedAtt as MessageAttachment] : [],
        reactions: [],
        receipts: [],
      };
      setMessages((prev) => prev.map((m) => (m.id === tempId ? realMsg : m)));

      // Broadcast media message immediately so peers see it in <100ms
      if (typingChannelRef.current) {
        void typingChannelRef.current.send({
          type: 'broadcast',
          event: 'new-message',
          payload: realMsg,
        });
      }

      // Sign & warm CDN URL in background without delaying message confirmation
      void signSingleStorageUrl('chat-media', storagePath, 7200).then((signed) => {
        if (signed) {
          setSignedUrls((prev) => ({ ...prev, [storagePath]: signed }));
        }
        window.setTimeout(() => URL.revokeObjectURL(localPreviewUrl), 1500);
      });

      debouncedRefreshConversations();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setErrorMsg(err instanceof Error ? err.message : 'Attachment upload failed.');
    } finally {
      if (!keepLocalUrl) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    }
  };

  const startVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (micStreamRef.current === stream) {
          micStreamRef.current = null;
        }
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 0) {
          const voiceFile = new File([blob], `voice-${Date.now()}.webm`, { type: blob.type });
          void handleUploadAttachment(voiceFile, 'voice');
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      setErrorMsg('Microphone permission is required to record voice messages.');
    }
  };

  const stopVoiceRecording = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const clearSelection = () => {
    setSelectedMsgIds([]);
    setShowSelectionMore(false);
  };

  const toggleSelectMessage = (msgId: string) => {
    setShowSelectionMore(false);
    setSelectedMsgIds((prev) =>
      prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
    );
  };

  const detectMentionTrigger = (text: string, caret: number) => {
    const beforeCaret = text.slice(0, caret);
    const match = beforeCaret.match(/(?:^|\s)@([^\s@]{0,24})$/);
    if (!match) {
      setMentionTrigger(null);
      return;
    }
    const atPos = beforeCaret.lastIndexOf('@');
    if (atPos >= 0) {
      setMentionTrigger({ start: atPos, end: caret, query: match[1] });
    } else {
      setMentionTrigger(null);
    }
  };

  const handlePickMention = (nameToInsert: string) => {
    if (!mentionTrigger) return;
    const before = composerText.slice(0, mentionTrigger.start);
    const after = composerText.slice(mentionTrigger.end);
    const inserted = `@${nameToInsert} `;
    const nextText = `${before}${inserted}${after}`;
    const nextCaret = before.length + inserted.length;
    setComposerText(nextText);
    setMentionTrigger(null);
    requestAnimationFrame(() => {
      const el = composerTextareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
        autoResizeComposer(el);
      }
    });
  };

  const syncTextareaSelection = () => {
    const el = composerTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end > start) {
      setComposerSelection({ start, end });
    } else {
      setComposerSelection(null);
    }
  };

  const handleApplyTextFormat = (fmt: TextFormatType) => {
    const el = composerTextareaRef.current;
    const start = el?.selectionStart ?? composerSelection?.start ?? 0;
    const end = el?.selectionEnd ?? composerSelection?.end ?? 0;
    if (end <= start) return;

    const result = applyMarkdownFormat(composerText, start, end, fmt);
    setComposerText(result.nextText);
    setComposerSelection({ start: result.nextSelectionStart, end: result.nextSelectionEnd });
    requestAnimationFrame(() => {
      if (composerTextareaRef.current) {
        composerTextareaRef.current.focus();
        composerTextareaRef.current.setSelectionRange(
          result.nextSelectionStart,
          result.nextSelectionEnd
        );
      }
    });
  };

  const toggleReaction = async (message: MessageRecord, emoji: string) => {
    clearSelection();
    const existing = message.reactions?.find(
      (r) => r.user_id === currentUser.id && r.reaction === emoji
    );

    // Optimistic reaction update
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== message.id) return m;
        const curr = m.reactions || [];
        if (existing) {
          return { ...m, reactions: curr.filter((r) => r.id !== existing.id) };
        }
        return {
          ...m,
          reactions: [
            ...curr,
            {
              id: `temp-rx-${crypto.randomUUID()}`,
              message_id: message.id,
              user_id: currentUser.id,
              reaction: emoji,
              created_at: new Date().toISOString(),
            },
          ],
        };
      })
    );

    const { error } = existing
      ? await supabase.from('message_reactions').delete().eq('id', existing.id)
      : await supabase.from('message_reactions').insert({
          message_id: message.id,
          user_id: currentUser.id,
          reaction: emoji,
        });

    if (error) {
      setErrorMsg(error.message);
      void loadMessages();
    }
  };

  const handleVotePoll = async (
    message: MessageRecord,
    optionId: string,
    allowMultiple: boolean
  ) => {
    if (message.local_status) return;
    if (!isOnline) {
      setErrorMsg('Connect to the internet to submit your vote.');
      return;
    }

    const reactionKey = makePollReactionKey(optionId);
    const currReactions = message.reactions || [];
    const existingSame = currReactions.find(
      (r) => r.user_id === currentUser.id && r.reaction === reactionKey
    );

    // Optimistic update
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== message.id) return m;
        const list = m.reactions || [];
        if (existingSame) {
          return {
            ...m,
            reactions: list.filter(
              (r) => !(r.user_id === currentUser.id && r.reaction === reactionKey)
            ),
          };
        }
        const filtered = allowMultiple
          ? list
          : list.filter((r) => !(r.user_id === currentUser.id && isPollReaction(r.reaction)));
        return {
          ...m,
          reactions: [
            ...filtered,
            {
              id: `temp-vote-${crypto.randomUUID()}`,
              message_id: message.id,
              user_id: currentUser.id,
              reaction: reactionKey,
              created_at: new Date().toISOString(),
            },
          ],
        };
      })
    );

    try {
      if (existingSame) {
        const { error } = await supabase
          .from('message_reactions')
          .delete()
          .eq('message_id', message.id)
          .eq('user_id', currentUser.id)
          .eq('reaction', reactionKey);
        if (error) throw error;
      } else {
        if (!allowMultiple) {
          const { error: delErr } = await supabase
            .from('message_reactions')
            .delete()
            .eq('message_id', message.id)
            .eq('user_id', currentUser.id)
            .like('reaction', 'poll:%');
          if (delErr) throw delErr;
        }
        const { error: insErr } = await supabase.from('message_reactions').insert({
          message_id: message.id,
          user_id: currentUser.id,
          reaction: reactionKey,
        });
        if (insErr) throw insErr;
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save poll vote.');
      void loadMessages();
    }
  };

  const deleteForMe = async (messageIds: string[]) => {
    clearSelection();
    setDeleteModalMsgs(null);
    const { error } = await supabase.from('message_hidden_for').upsert(
      messageIds.map((id) => ({
        message_id: id,
        user_id: currentUser.id,
      })),
      { onConflict: 'message_id,user_id' }
    );
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    const delSet = new Set(messageIds);
    setMessages((prev) => prev.filter((m) => !delSet.has(m.id)));
  };

  const canDeleteForEveryoneAll = (msgs: MessageRecord[]) => {
    const isAdmin = globalRole === 'super_admin' || globalRole === 'admin';
    return msgs.every((m) => {
      if (m.is_deleted_for_everyone) return false;
      if (isAdmin) return true;
      const ageMinutes = (Date.now() - new Date(m.created_at).getTime()) / 60000;
      return m.sender_id === currentUser.id && ageMinutes <= 60;
    });
  };

  const deleteForEveryone = async (targetMsgs: MessageRecord[]) => {
    clearSelection();
    setDeleteModalMsgs(null);
    if (!canDeleteForEveryoneAll(targetMsgs)) {
      setErrorMsg('You can only delete your own messages for everyone within 60 minutes.');
      return;
    }
    const deletedAt = new Date().toISOString();
    const ids = targetMsgs.map((m) => m.id);
    const idSet = new Set(ids);
    setMessages((prev) =>
      prev.map((m) =>
        idSet.has(m.id)
          ? { ...m, is_deleted_for_everyone: true, deleted_at: deletedAt, body: null }
          : m
      )
    );
    const { error } = await supabase
      .from('messages')
      .update({ is_deleted_for_everyone: true, deleted_at: deletedAt, body: null })
      .in('id', ids);
    if (error) {
      setErrorMsg(error.message);
      void loadMessages();
    }
  };

  const handlePinMessage = async (messageId: string) => {
    clearSelection();
    if (!conversation.group?.id) return;
    const { error } = await supabase
      .from('groups')
      .update({ pinned_message_id: messageId })
      .eq('id', conversation.group.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    onRefreshConversations();
  };

  const handleForwardMessage = async (targetConvId: string) => {
    if (!forwardingMsg) return;
    const { error } = await supabase.from('messages').insert({
      conversation_id: targetConvId,
      sender_id: currentUser.id,
      message_type: 'text',
      body: forwardingMsg.body || '[Forwarded media]',
      forwarded_from_message_id: forwardingMsg.id,
    });
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setForwardingMsg(null);
    onRefreshConversations();
  };

  const toggleMuteChat = async () => {
    setShowChatMenu(false);
    const isMuted =
      conversation.member_state?.muted_until &&
      new Date(conversation.member_state.muted_until).getTime() > Date.now();
    const nextMutedUntil = isMuted ? null : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await supabase
      .from('conversation_members')
      .update({ muted_until: nextMutedUntil })
      .eq('conversation_id', conversation.id)
      .eq('user_id', currentUser.id);
    onRefreshConversations();
  };

  const togglePinChat = async () => {
    setShowChatMenu(false);
    await supabase
      .from('conversation_members')
      .update({ is_pinned: !conversation.member_state?.is_pinned })
      .eq('conversation_id', conversation.id)
      .eq('user_id', currentUser.id);
    onRefreshConversations();
  };

  const handleClearChat = async () => {
    setShowChatMenu(false);
    const cachedList = loadCachedChatMessages(conversation.id);
    const latestMs = [...messages, ...cachedList].reduce(
      (max, m) => Math.max(max, new Date(m.created_at).getTime() || 0),
      0
    );
    const cutoffIso = new Date(Math.max(Date.now(), latestMs + 1)).toISOString();

    localClearedAtRef.current = cutoffIso;
    clearCachedChatMessages(conversation.id, currentUser.id, cutoffIso);
    saveQueuedMessages(
      loadQueuedMessages().filter((q) => q.conversationId !== conversation.id)
    );
    setMessages([]);
    setHasMore(false);
    setReplyTo(null);
    setEditingMsg(null);
    setSelectedMsgIds([]);

    const { data: updatedRows, error: upErr } = await supabase
      .from('conversation_members')
      .update({ cleared_at: cutoffIso })
      .eq('conversation_id', conversation.id)
      .eq('user_id', currentUser.id)
      .select('conversation_id');

    if (upErr || !updatedRows || updatedRows.length === 0) {
      await supabase
        .from('conversation_members')
        .upsert(
          {
            conversation_id: conversation.id,
            user_id: currentUser.id,
            cleared_at: cutoffIso,
          },
          { onConflict: 'conversation_id,user_id' }
        );
    }

    setStatusNotice('Chat history cleared.');
    window.setTimeout(() => setStatusNotice(null), 2800);
    onRefreshConversations();
  };

  const handleBlockUser = async () => {
    setShowChatMenu(false);
    if (!conversation.other_user) return;
    const { error } = await supabase.from('blocked_users').upsert(
      {
        blocker_id: currentUser.id,
        blocked_id: conversation.other_user.id,
      },
      { onConflict: 'blocker_id,blocked_id' }
    );
    if (error) {
      setErrorMsg(extractSupabaseErrorMessage(error, 'Could not block user.'));
      return;
    }
    setErrorMsg(`${conversation.other_user.full_name} has been blocked.`);
    onRefreshConversations();
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('reports').insert({
      reporter_id: currentUser.id,
      reported_user_id: isGroup ? null : conversation.other_user?.id || null,
      group_id: isGroup ? conversation.group?.id || null : null,
      reason: reportReason,
      details: `Reported from conversation ${conversation.id}`,
    });
    if (error) {
      setErrorMsg(extractSupabaseErrorMessage(error, 'Could not submit report. Please try again.'));
      return;
    }
    setReportModalOpen(false);
    setErrorMsg('Report submitted to department administrators for review.');
  };

  const handleSetDisappearingSeconds = async (seconds: number | null) => {
    setDisappearingModalOpen(false);
    setDisappearingSeconds(seconds);
    const { error } = await supabase
      .from('conversations')
      .update({ disappearing_seconds: seconds })
      .eq('id', conversation.id);
    if (error) {
      setErrorMsg(
        extractSupabaseErrorMessage(
          error,
          'Could not save disappearing timer. Ensure migration 003 is applied in Supabase.'
        )
      );
      return;
    }
    const label = DISAPPEARING_OPTIONS.find((o) => o.seconds === seconds)?.label || 'Off';
    setErrorMsg(
      seconds
        ? `Disappearing messages enabled: new messages expire after ${label}.`
        : 'Disappearing messages turned off for this chat.'
    );
    onRefreshConversations();
  };

  const pinnedMessage = useMemo(
    () => messages.find((m) => m.id === conversation.group?.pinned_message_id),
    [messages, conversation.group?.pinned_message_id]
  );

  const visibleMessages = useMemo(() => {
    const activeOnly = messages.filter(
      (m) => !m.expires_at || new Date(m.expires_at).getTime() > nowMs
    );
    if (!searchQuery.trim()) return activeOnly;
    const q = searchQuery.toLowerCase();
    return activeOnly.filter((m) => formatMessagePreview(m.body).toLowerCase().includes(q));
  }, [messages, nowMs, searchQuery]);

  const isMuted =
    conversation.member_state?.muted_until &&
    new Date(conversation.member_state.muted_until).getTime() > Date.now();

  const selectedMessages = useMemo(
    () => messages.filter((m) => selectedMsgIds.includes(m.id)),
    [messages, selectedMsgIds]
  );
  const singleSelectedMsg = selectedMessages.length === 1 ? selectedMessages[0] : null;
  const inSelectionMode = selectedMessages.length > 0;

  return (
    <div className="flex flex-col h-full w-full max-w-full bg-[#EFEAE2] dark:bg-[#0D141E] relative overflow-hidden">
      {/* Subtle centered transparent department logo watermark behind messages */}
      <div className="pointer-events-none select-none absolute inset-0 flex flex-col items-center justify-center z-0 gap-1.5">
        <TransparentLogo
          src={resolveBrandLogoUrl(brandLogo)}
          alt=""
          className="w-72 h-72 object-contain opacity-[0.075] dark:opacity-[0.06]"
        />
        <span className="font-display text-[10px] font-extrabold tracking-[0.22em] uppercase text-[#007A33]/20 dark:text-white/15">
          {brandTitle}
        </span>
      </div>

      {/* Chat Header OR WhatsApp Contextual Selection Bar */}
      {inSelectionMode ? (
        <header className="relative z-30 pt-safe flex items-center justify-between gap-2 px-2 sm:px-4 min-h-14 py-1 w-full max-w-full bg-[#0B2348] dark:bg-[#202C33] text-white shrink-0 shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={clearSelection}
              aria-label="Clear selection"
              className="p-2 rounded-full hover:bg-white/10 w-10 h-10 flex items-center justify-center cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="text-base font-bold tabular-nums">{selectedMessages.length}</span>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {singleSelectedMsg && !singleSelectedMsg.is_deleted_for_everyone && (
              <button
                type="button"
                onClick={() => {
                  setEditingMsg(null);
                  setReplyTo(singleSelectedMsg);
                  clearSelection();
                }}
                aria-label="Reply"
                title="Reply"
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <Reply className="w-4.5 h-4.5" />
              </button>
            )}

            {singleSelectedMsg && !singleSelectedMsg.is_deleted_for_everyone && (
              <button
                type="button"
                onClick={() => {
                  const cleanText = parseSilentBody(singleSelectedMsg.body).displayBody;
                  const res = toggleStarMessage(currentUser.id, {
                    id: singleSelectedMsg.id,
                    conversationId: conversation.id,
                    chatTitle,
                    senderName: singleSelectedMsg.sender?.full_name || chatTitle,
                    body: formatMessagePreview(cleanText, singleSelectedMsg.message_type),
                    messageType: singleSelectedMsg.message_type,
                    createdAt: singleSelectedMsg.created_at,
                  });
                  setStarredIdSet(new Set(res.items.map((i) => i.id)));
                  clearSelection();
                }}
                aria-label={starredIdSet.has(singleSelectedMsg.id) ? 'Unstar message' : 'Star message'}
                title={starredIdSet.has(singleSelectedMsg.id) ? 'Unstar message' : 'Bookmark message'}
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <Star
                  className={`w-4.5 h-4.5 ${
                    starredIdSet.has(singleSelectedMsg.id) ? 'fill-amber-400 text-amber-400' : ''
                  }`}
                />
              </button>
            )}

            {singleSelectedMsg && !singleSelectedMsg.is_deleted_for_everyone && (
              <button
                type="button"
                onClick={() => {
                  speakSingleMessage(singleSelectedMsg);
                  clearSelection();
                }}
                aria-label="Listen to this message"
                title={`Listen to this message (${selectedAiVoice})`}
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <Volume2 className="w-4.5 h-4.5" />
              </button>
            )}

            {singleSelectedMsg && !singleSelectedMsg.is_deleted_for_everyone && (
              <button
                type="button"
                onClick={() => {
                  startChatReaderFromMessage(singleSelectedMsg);
                  clearSelection();
                }}
                aria-label="Read chat from this message"
                title="Read from this message"
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <AudioLines className="w-4.5 h-4.5" />
              </button>
            )}

            {singleSelectedMsg && !singleSelectedMsg.local_status && !singleSelectedMsg.is_deleted_for_everyone && (
              <button
                type="button"
                onClick={() => {
                  setMessageInfoTarget(singleSelectedMsg);
                  clearSelection();
                }}
                aria-label="Message info"
                title="Message info (Read & Seen)"
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <Info className="w-4.5 h-4.5" />
              </button>
            )}

            {singleSelectedMsg && canPinOrModerate && !singleSelectedMsg.is_deleted_for_everyone && (
              <button
                type="button"
                onClick={() => void handlePinMessage(singleSelectedMsg.id)}
                aria-label="Pin message"
                title="Pin message"
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <Pin className="w-4.5 h-4.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setDeleteModalMsgs(selectedMessages)}
              aria-label="Delete selected messages"
              title="Delete"
              className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
            >
              <Trash2 className="w-4.5 h-4.5" />
            </button>

            {singleSelectedMsg && !singleSelectedMsg.is_deleted_for_everyone && (
              <button
                type="button"
                onClick={() => {
                  setForwardingMsg(singleSelectedMsg);
                  clearSelection();
                }}
                aria-label="Forward message"
                title="Forward"
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <Forward className="w-4.5 h-4.5" />
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSelectionMore((s) => !s)}
                aria-label="More message actions"
                className="p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <MoreVertical className="w-4.5 h-4.5" />
              </button>

              {showSelectionMore && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setShowSelectionMore(false)}
                  />
                  <div className="fixed top-16 right-2 w-56 max-w-[calc(100vw-1rem)] rounded-xl bg-white dark:bg-[#233138] text-slate-800 dark:text-[#E9EDEF] border border-slate-200 dark:border-[#2A3942] shadow-xl py-1.5 z-40 text-xs">
                    {singleSelectedMsg && !singleSelectedMsg.local_status && (
                      <button
                        type="button"
                        onClick={() => {
                          setMessageInfoTarget(singleSelectedMsg);
                          clearSelection();
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer font-semibold text-[#087A45] dark:text-[#00A884]"
                      >
                        <Info className="w-3.5 h-3.5" /> Info · Who read &amp; saw this
                      </button>
                    )}

                    {singleSelectedMsg?.body &&
                      !parsePollPayload(singleSelectedMsg.body) &&
                      !isStickerMessageBody(singleSelectedMsg.body) && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(
                              formatMessagePreview(
                                parseSilentBody(singleSelectedMsg.body).displayBody,
                                singleSelectedMsg.message_type
                              )
                            );
                            clearSelection();
                          }}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" /> Copy text
                        </button>
                      )}

                    {singleSelectedMsg &&
                      !singleSelectedMsg.is_deleted_for_everyone &&
                      (() => {
                        const lec = parseLectureAnnouncementMessage(singleSelectedMsg.body);
                        const linkCard = parseLinkCardPayload(singleSelectedMsg.body);
                        const isEditableAdminAnn =
                          lec &&
                          (singleSelectedMsg.sender_id === currentUser.id || canPinOrModerate);
                        const isEditableOwn =
                          singleSelectedMsg.sender_id === currentUser.id &&
                          singleSelectedMsg.message_type === 'text' &&
                          !parsePollPayload(singleSelectedMsg.body) &&
                          !isStickerMessageBody(singleSelectedMsg.body) &&
                          !parseGifPayload(singleSelectedMsg.body) &&
                          !parseStatusReplyPayload(singleSelectedMsg.body);

                        if (isEditableAdminAnn) {
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAnnouncementMsg(singleSelectedMsg);
                                setLectureSlots(
                                  lec.lectures.length > 0
                                    ? lec.lectures
                                    : [{ courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' }]
                                );
                                setAnnouncedBy(lec.announcedBy || currentUser.full_name);
                                setLectureModalOpen(true);
                                clearSelection();
                              }}
                              className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer font-semibold text-[#087A45] dark:text-[#00A884]"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Edit announcement
                            </button>
                          );
                        }
                        if (linkCard && singleSelectedMsg.sender_id === currentUser.id) {
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingLinkMsg(singleSelectedMsg);
                                setLinkHeading(linkCard.heading);
                                setLinkUrl(linkCard.url);
                                setLinkNote(linkCard.note || '');
                                setLinkModalOpen(true);
                                clearSelection();
                              }}
                              className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Edit link
                            </button>
                          );
                        }
                        if (isEditableOwn) {
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(null);
                                setEditingMsg(singleSelectedMsg);
                                setComposerText(parseSilentBody(singleSelectedMsg.body).displayBody);
                                clearSelection();
                              }}
                              className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Edit message
                            </button>
                          );
                        }
                        return null;
                      })()}

                    {onAskAI &&
                      singleSelectedMsg?.body &&
                      !singleSelectedMsg.is_deleted_for_everyone &&
                      !parsePollPayload(singleSelectedMsg.body) && (
                        <button
                          type="button"
                          onClick={() => {
                            const txt = formatMessagePreview(
                              parseSilentBody(singleSelectedMsg.body).displayBody,
                              singleSelectedMsg.message_type
                            );
                            clearSelection();
                            onAskAI(txt);
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-[#087A45] dark:text-[#00A884] hover:bg-emerald-50 dark:hover:bg-[#182229] flex items-center gap-2.5 font-semibold cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Ask / Translate with AI
                        </button>
                      )}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>
      ) : (
        <header className="relative z-20 pt-safe flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-4 min-h-14 py-1 w-full max-w-full bg-[#087A45] dark:bg-[#202C33] text-white shrink-0 border-b border-transparent dark:border-[#222E35]">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back to chats"
                className="p-1.5 sm:p-2 -ml-0.5 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 shrink-0 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isGroup && conversation.group?.id && onOpenGroupInfo) {
                  onOpenGroupInfo(conversation.group.id);
                } else if (!isGroup && conversation.other_user && onViewProfile) {
                  onViewProfile(conversation.other_user);
                }
              }}
              className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            >
              <Avatar
                src={isGroup ? conversation.group?.avatar_url : conversation.other_user?.avatar_url}
                name={chatTitle}
                size="sm"
                isOnline={isOtherOnline}
                showOnline={!isGroup}
                hasActiveStatus={Boolean(!isGroup && conversation.other_user?.id && activeStatusUserIds?.has(conversation.other_user.id))}
              />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold truncate leading-tight flex items-center gap-1.5">
                  <span className="truncate">{chatTitle}</span>
                  {disappearingSeconds && (
                    <Timer className="w-3.5 h-3.5 text-emerald-200 shrink-0" aria-label="Disappearing messages active" />
                  )}
                </h2>
                <p className="text-[11px] text-white/85 truncate leading-tight mt-0.5">
                  {typingUsers.length > 0
                    ? `${typingUsers[0]} is typing...`
                    : isGroup
                      ? `${conversation.group?.member_count ?? Math.max(1, mentionCandidates.length + 1)} members${
                          groupOnlineCount > 0 ? ` · ${groupOnlineCount} online` : ''
                        }${conversation.group?.is_announcement_group ? ' · Announcements' : ''}`
                      : isOtherOnline
                        ? 'Online · Tap for profile'
                        : conversation.other_user?.last_seen_at
                          ? `Last seen ${formatTimeShort(conversation.other_user.last_seen_at)}`
                          : `${formatDisplayAdmission(conversation.other_user?.admission_number)} · Tap for profile`}
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {!isGroup && conversation.other_user && (
              <>
                <button
                  type="button"
                  onClick={() => onStartCall(conversation.other_user!, 'voice', conversation.id)}
                  aria-label="Start voice call"
                  className="p-1.5 sm:p-2 rounded-full hover:bg-white/10 w-8 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
                >
                  <Phone className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onStartCall(conversation.other_user!, 'video', conversation.id)}
                  aria-label="Start video call"
                  className="p-1.5 sm:p-2 rounded-full hover:bg-white/10 w-8 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
                >
                  <Video className="w-4 h-4" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setShowChatMenu(false);
                if (chatReaderActive) {
                  stopAllAiReading();
                } else {
                  void startChatReader(0);
                }
              }}
              aria-label={chatReaderActive ? 'Stop ZACAST AI reading chat' : 'Read chat aloud with ZACAST AI'}
              title={
                chatReaderActive
                  ? 'Stop ZACAST AI reader'
                  : `ZACAST AI read all messages (${selectedAiVoice})`
              }
              className={`p-1.5 sm:p-2 rounded-full w-8 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer transition-colors ${
                chatReaderActive
                  ? 'bg-amber-400 text-[#0B2348] animate-pulse'
                  : 'hover:bg-white/10 text-white'
              }`}
            >
              {chatReaderActive ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowChatMenu(false);
                setSearchOpen((s) => !s);
              }}
              aria-label="Search messages"
              className="p-1.5 sm:p-2 rounded-full hover:bg-white/10 w-8 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setShowEmojiPicker(false);
                  setShowChatMenu((s) => !s);
                }}
                aria-label="Chat options"
                className="p-1.5 sm:p-2 rounded-full hover:bg-white/10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {showChatMenu && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setShowChatMenu(false)}
                  />
                  <div className="fixed top-[calc(3.5rem+env(safe-area-inset-top,0px))] right-2 w-56 max-w-[calc(100vw-1rem)] max-h-[75vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-xl py-1 z-40 text-xs">
                    {!isGroup && conversation.other_user && onViewProfile && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowChatMenu(false);
                          onViewProfile(conversation.other_user!);
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                      >
                        <User className="w-3.5 h-3.5 text-[#087A45]" />
                        View contact profile
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowChatMenu(false);
                        setVoicePickerOpen((v) => !v);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Volume2 className="w-3.5 h-3.5 text-[#087A45]" />
                        ZACAST AI Reader Voice
                      </span>
                      <span className="text-[10px] font-bold text-[#087A45]">{selectedAiVoice}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowChatMenu(false);
                        setDisappearingModalOpen(true);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Timer className="w-3.5 h-3.5 text-[#087A45]" />
                        Disappearing messages
                      </span>
                      <span className="text-[10px] font-semibold text-[#087A45]">
                        {DISAPPEARING_OPTIONS.find((o) => o.seconds === disappearingSeconds)?.label || 'Off'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowChatMenu(false);
                        if (chatLocked) {
                          removeChatLock(currentUser.id, conversation.id);
                          setChatLocked(false);
                          window.dispatchEvent(new Event('zacast-chat-locks-updated'));
                          setErrorMsg('Chat PIN lock removed for this conversation.');
                        } else {
                          setChatLockPinInput('');
                          setChatLockModalOpen(true);
                        }
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      {chatLocked ? (
                        <Unlock className="w-3.5 h-3.5 text-[#087A45]" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-[#087A45]" />
                      )}
                      {chatLocked ? 'Remove chat PIN lock' : 'Lock chat with PIN'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void togglePinChat()}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <Pin className="w-3.5 h-3.5" />
                      {conversation.member_state?.is_pinned ? 'Unpin chat' : 'Pin chat'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleMuteChat()}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      {isMuted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                      {isMuted ? 'Unmute notifications' : 'Mute notifications'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleClearChat()}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear chat
                    </button>
                    {!isGroup && conversation.other_user && (
                      <button
                        type="button"
                        onClick={() => void handleBlockUser()}
                        className="w-full px-3.5 py-2.5 text-left text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-2 cursor-pointer"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        Block user
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowChatMenu(false);
                        setReportModalOpen(true);
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 flex items-center gap-2 cursor-pointer"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Report
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Viewport-safe Quick Emoji Reaction Strip when a single message is selected */}
      <AnimatePresence>
        {singleSelectedMsg && !singleSelectedMsg.is_deleted_for_everyone && !singleSelectedMsg.local_status && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.14 }}
            className="relative z-20 flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white/95 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 shadow-2xs"
          >
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1 hidden sm:inline">
              React:
            </span>
            {QUICK_REACTION_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => void toggleReaction(singleSelectedMsg, em)}
                className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-lg active:scale-110 transition-transform cursor-pointer"
              >
                {em}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ZACAST AI Chat Reader & Single Voice Dropdown Button (matching ZACAST AI page) */}
      {(chatReaderActive || voicePickerOpen) && (
        <div
          className="relative z-30 bg-[#0B2348] dark:bg-[#111B21] border-b border-emerald-500/30 text-white px-3 py-2 shadow-sm"
          aria-label="ZACAST AI Chat Reader"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Volume2
                className={`w-4 h-4 shrink-0 text-emerald-300 ${chatReaderActive ? 'animate-pulse' : ''}`}
              />
              <span className="font-bold truncate">
                {chatReaderActive
                  ? `ZACAST AI · ${chatReaderIndex + 1}/${Math.max(1, chatReaderTotal)}${
                      chatReaderSender ? ` · ${chatReaderSender}` : ''
                    }`
                  : 'ZACAST AI Reader'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Single Voices Dropdown Button matching ZACAST AI page */}
              <button
                type="button"
                onClick={() => setVoiceMenuOpen((prev) => !prev)}
                aria-label="Choose ZACAST AI voice"
                aria-expanded={voiceMenuOpen}
                title="Select ZACAST AI Voice"
                className="min-h-[30px] px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                <AudioLines className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
                <span className="max-w-[76px] truncate">{selectedAiVoice}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    voiceMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {chatReaderActive ? (
                <>
                  <button
                    type="button"
                    disabled={chatReaderIndex <= 0}
                    onClick={() => void startChatReader(Math.max(0, chatReaderIndex - 1))}
                    aria-label="Previous message"
                    className="p-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={chatReaderIndex >= chatReaderTotal - 1}
                    onClick={() =>
                      void startChatReader(Math.min(chatReaderTotal - 1, chatReaderIndex + 1))
                    }
                    aria-label="Next message"
                    className="p-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={stopAllAiReading}
                    className="px-2.5 py-1 rounded-lg bg-red-500 hover:bg-red-600 text-white text-[11px] font-bold cursor-pointer"
                  >
                    Stop
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void startChatReader(0)}
                    className="px-2.5 py-1 rounded-lg bg-[#00843D] hover:bg-[#00A884] text-white text-[11px] font-bold cursor-pointer"
                  >
                    Read Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceMenuOpen(false);
                      setVoicePickerOpen(false);
                    }}
                    aria-label="Close voice selector"
                    className="p-1 rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {voiceMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setVoiceMenuOpen(false)}
              />
              <div
                role="menu"
                aria-label="Select ZACAST AI voice"
                className="absolute left-2 right-2 sm:left-auto sm:right-3 sm:w-64 top-full mt-1.5 max-h-[65vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#233138] text-slate-900 dark:text-slate-100 shadow-2xl border border-emerald-100 dark:border-slate-700 py-1.5 z-50"
              >
                <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-700 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[#00843D] dark:text-emerald-400" />
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#006B2E] dark:text-emerald-300">
                    Select AI Voice ({AI_VOICE_PRESETS.length})
                  </span>
                </div>
                {AI_VOICE_PRESETS.map((preset) => {
                  const active = selectedAiVoice === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => handleSelectAiVoice(preset.id)}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 text-xs hover:bg-emerald-50 dark:hover:bg-slate-700/60 cursor-pointer ${
                        active
                          ? 'bg-emerald-50/80 dark:bg-emerald-950/40 text-[#007A33] dark:text-emerald-300 font-bold'
                          : 'text-slate-700 dark:text-slate-200 font-medium'
                      }`}
                    >
                      <div>
                        <p className="leading-tight">
                          {preset.label} ({preset.gender === 'female' ? 'F' : 'M'})
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {preset.tone}
                        </p>
                      </div>
                      {active && (
                        <Check className="w-4 h-4 text-[#00843D] dark:text-emerald-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Search bar */}
      {searchOpen && (
        <div className="relative z-10 flex items-center gap-2 px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search messages in this chat..."
            autoFocus
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            className="p-1.5 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pinned group announcement */}
      {pinnedMessage && (
        <div className="relative z-10 flex items-center justify-between gap-2 px-4 py-2 bg-[#E6F4EC] dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-900 text-xs text-[#0B2348] dark:text-emerald-200">
          <div className="flex items-center gap-2 min-w-0">
            <Pin className="w-3.5 h-3.5 text-[#087A45] shrink-0" />
            <span className="font-semibold shrink-0">Pinned:</span>
            <span className="truncate">{formatMessagePreview(pinnedMessage.body, pinnedMessage.message_type)}</span>
          </div>
          {canPinOrModerate && (
            <button
              type="button"
              onClick={async () => {
                await supabase.from('groups').update({ pinned_message_id: null }).eq('id', conversation.group!.id);
                onRefreshConversations();
              }}
              className="text-slate-500 hover:text-slate-800 p-1 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {statusNotice && (
        <div className="relative z-10 flex items-center justify-between gap-2 px-4 py-2 bg-[#E6F4EC] dark:bg-[#005C4B]/40 text-xs text-[#007A33] dark:text-emerald-200 border-b border-[#087A45]/20 dark:border-[#00A884]/30 font-medium">
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-4 h-4 shrink-0" />
            {statusNotice}
          </span>
          <button type="button" onClick={() => setStatusNotice(null)} className="cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="relative z-10 flex items-center justify-between gap-2 px-4 py-2 bg-red-50 dark:bg-red-950/60 text-xs text-red-700 dark:text-red-300 border-b border-red-200 dark:border-red-900">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Message List */}
      <div
        onClick={() => {
          if (showAttachMenu) setShowAttachMenu(false);
          if (showChatMenu) setShowChatMenu(false);
        }}
        className="relative z-10 flex-1 overflow-y-auto scroll-smooth-touch px-3 sm:px-6 py-4 space-y-2.5"
      >
        {hasMore && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => {
                const oldest = messages[0]?.created_at;
                if (oldest) void loadMessages(oldest);
              }}
              className="px-4 py-1.5 rounded-full bg-white/90 dark:bg-slate-800 text-xs font-medium text-[#0B2348] dark:text-slate-200 shadow-xs hover:bg-white cursor-pointer"
            >
              {loadingOlder ? 'Loading...' : 'Load older messages'}
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-12 text-xs text-slate-500">
            Loading conversation...
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="bg-white/90 dark:bg-slate-800/90 px-4 py-2.5 rounded-xl text-xs text-slate-600 dark:text-slate-300 shadow-xs max-w-xs">
              {searchQuery ? 'No messages match your search.' : 'No messages yet. Say hello to start the conversation.'}
            </div>
          </div>
        ) : (
          visibleMessages.map((msg, idx) => {
            const isMine = msg.sender_id === currentUser.id;
            const prevMsg = visibleMessages[idx - 1];
            const showDateSep =
              !prevMsg || new Date(prevMsg.created_at).toDateString() !== new Date(msg.created_at).toDateString();

            const replyTarget = msg.reply_to_message_id
              ? messages.find((m) => m.id === msg.reply_to_message_id)
              : null;

            const allRead =
              isMine &&
              msg.receipts &&
              msg.receipts.some((r) => r.user_id !== currentUser.id && r.read_at);
            const allDelivered =
              isMine &&
              msg.receipts &&
              msg.receipts.some((r) => r.user_id !== currentUser.id && r.delivered_at);

            const isSticker =
              !msg.is_deleted_for_everyone &&
              msg.message_type === 'text' &&
              isStickerMessageBody(parseSilentBody(msg.body).displayBody);
            const isSpeakingThis = speakingMsgId === msg.id;

            return (
              <React.Fragment key={msg.id}>
                {showDateSep && (
                  <div className="flex justify-center my-2">
                    <span className="px-3 py-1 rounded-lg bg-white/90 dark:bg-slate-800/90 text-[11px] font-medium text-slate-600 dark:text-slate-300 shadow-2xs">
                      {new Date(msg.created_at).toLocaleDateString([], {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </div>
                )}

                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  onClick={() => {
                    if (inSelectionMode && !msg.local_status) {
                      toggleSelectMessage(msg.id);
                    }
                  }}
                  onPointerDown={() => {
                    if (msg.local_status) return;
                    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
                    longPressTimerRef.current = window.setTimeout(() => {
                      toggleSelectMessage(msg.id);
                    }, 420);
                  }}
                  onPointerUp={() => {
                    if (longPressTimerRef.current) {
                      window.clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onPointerLeave={() => {
                    if (longPressTimerRef.current) {
                      window.clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onContextMenu={(e) => {
                    if (!msg.local_status) {
                      e.preventDefault();
                      toggleSelectMessage(msg.id);
                    }
                  }}
                  className={`flex transition-colors rounded-xl px-1 py-0.5 ${
                    selectedMsgIds.includes(msg.id)
                      ? 'bg-[#087A45]/15 dark:bg-emerald-500/20'
                      : isSpeakingThis
                        ? 'bg-emerald-500/15 ring-1 ring-emerald-500/40'
                        : ''
                  } ${isMine ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`group relative max-w-[85%] sm:max-w-[70%] rounded-2xl transition-opacity ${
                      msg.local_status === 'sending' ? 'opacity-90' : ''
                    } ${
                      isSticker
                        ? 'px-1.5 py-1 bg-transparent shadow-none text-slate-900 dark:text-[#E9EDEF]'
                        : isMine
                          ? 'px-3.5 py-2 shadow-2xs bg-[#D9FDD3] dark:bg-[#005C4B] text-slate-900 dark:text-[#E9EDEF] rounded-tr-xs'
                          : 'px-3.5 py-2 shadow-2xs bg-white dark:bg-[#202C33] text-slate-900 dark:text-[#E9EDEF] rounded-tl-xs'
                    }`}
                  >
                    {/* Sender Name in Groups */}
                    {isGroup && !isMine && (
                      <p className="text-[11px] font-bold text-[#087A45] dark:text-[#00A884] mb-0.5 flex items-center gap-1.5">
                        <span>{msg.sender?.full_name || 'Member'}</span>
                        {msg.sender?.is_lecturer && (
                          <span className="px-1.5 py-0.2 rounded bg-[#087A45]/10 dark:bg-[#00A884]/20 text-[9px] uppercase tracking-wide">
                            Lecturer
                          </span>
                        )}
                      </p>
                    )}

                    {/* Forwarded label */}
                    {msg.forwarded_from_message_id && (
                      <p className="text-[11px] italic text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1">
                        <Forward className="w-3 h-3" /> Forwarded
                      </p>
                    )}

                    {/* WhatsApp-style Quoted Reply Preview */}
                    {replyTarget && (
                      <div className="mb-1.5 rounded-lg border-l-4 border-[#00A884] bg-black/[0.06] dark:bg-black/25 px-2.5 py-1.5 text-xs">
                        <p className="font-bold text-[#087A45] dark:text-[#4ADE80] text-[11px] truncate">
                          {replyTarget.sender_id === currentUser.id
                            ? 'You'
                            : replyTarget.sender?.full_name || 'Reply'}
                        </p>
                        <p className="truncate text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 max-w-full">
                          {replyTarget.message_type === 'voice' && <Mic className="w-3 h-3 shrink-0 text-[#087A45]" />}
                          {replyTarget.message_type === 'image' && <ImageIcon className="w-3 h-3 shrink-0 text-[#087A45]" />}
                          {replyTarget.message_type === 'video' && <Video className="w-3 h-3 shrink-0 text-[#087A45]" />}
                          {replyTarget.message_type === 'document' && <FileText className="w-3 h-3 shrink-0 text-[#087A45]" />}
                          <span className="truncate">
                            {replyTarget.is_deleted_for_everyone
                              ? 'Deleted message'
                              : formatMessagePreview(
                                  parseSilentBody(replyTarget.body).displayBody,
                                  replyTarget.message_type
                                )}
                          </span>
                        </p>
                      </div>
                    )}

                    {/* Deleted state */}
                    {msg.is_deleted_for_everyone ? (
                      <p className="text-xs italic text-slate-500 dark:text-slate-400">
                        This message was deleted
                      </p>
                    ) : (
                      <>
                        {/* Attachments */}
                        {(msg.attachments || []).map((att: MessageAttachment) => {
                          const url = signedUrls[att.storage_path];
                          if (att.mime_type?.startsWith('image/') && url) {
                            return (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() =>
                                  setPreviewAttachment({
                                    title: att.file_name,
                                    fileName: att.file_name,
                                    url,
                                    mimeType: att.mime_type,
                                    fileSizeBytes: att.file_size_bytes,
                                  })
                                }
                                aria-label={`Open image ${att.file_name}`}
                                className="block mb-1.5 cursor-pointer text-left"
                              >
                                <img
                                  src={url}
                                  alt={att.file_name}
                                  className="rounded-xl max-h-64 w-auto object-cover"
                                />
                              </button>
                            );
                          }
                          if (att.mime_type?.startsWith('video/') && url) {
                            return (
                              <video key={att.id} src={url} controls className="rounded-xl max-h-64 w-full mb-1.5" />
                            );
                          }
                          if ((att.mime_type?.startsWith('audio/') || msg.message_type === 'voice') && url) {
                            const hasAnyRead = Boolean(
                              msg.receipts && msg.receipts.some((r) => r.user_id !== currentUser.id && r.read_at)
                            );
                            return (
                              <VoiceMessagePlayer
                                key={att.id}
                                src={url}
                                seedKey={att.storage_path || att.id}
                                senderName={msg.sender?.full_name || (isMine ? currentUser.full_name : chatTitle)}
                                senderAvatarUrl={msg.sender?.avatar_url || (isMine ? currentUser.avatar_url : conversation.other_user?.avatar_url)}
                                isMine={isMine}
                                isPlayed={playedVoiceIds.has(msg.id) || (isMine && hasAnyRead)}
                                onFirstPlay={() => markVoicePlayed(msg.id)}
                              />
                            );
                          }
                          if (!url) {
                            return (
                              <div
                                key={att.id}
                                className="flex items-center gap-2.5 p-2 rounded-xl bg-black/5 dark:bg-white/10 mb-1.5 opacity-70"
                              >
                                <FileText className="w-5 h-5 text-[#0B2348] dark:text-emerald-300 shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-medium truncate">{att.file_name}</p>
                                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {formatFileSize(att.file_size_bytes)} · Unavailable offline
                                  </p>
                                </div>
                              </div>
                            );
                          }
                          return (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() =>
                                setPreviewAttachment({
                                  title: att.file_name,
                                  fileName: att.file_name,
                                  url,
                                  mimeType: att.mime_type,
                                  fileSizeBytes: att.file_size_bytes,
                                })
                              }
                              aria-label={`Open ${att.file_name}`}
                              className="w-full text-left flex items-center gap-2.5 p-2 rounded-xl bg-black/5 dark:bg-white/10 mb-1.5 hover:bg-black/10 dark:hover:bg-white/15 transition-colors cursor-pointer"
                            >
                              <FileText className="w-5 h-5 text-[#0B2348] dark:text-emerald-300 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium truncate">{att.file_name}</p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {formatFileSize(att.file_size_bytes)} · Tap to open
                                </p>
                              </div>
                              <a
                                href={url}
                                download={att.file_name}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Download ${att.file_name}`}
                                className="p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
                              >
                                <Download className="w-4 h-4 text-slate-500" />
                              </a>
                            </button>
                          );
                        })}

                        {/* Poll Bubble, Call Event Card, or Text Body */}
                        {(() => {
                          const callLog =
                            msg.message_type === 'text' ? parseCallLogPayload(msg.body) : null;
                          if (callLog) {
                            const isMissedOrUnanswered =
                              callLog.outcome === 'missed' ||
                              callLog.outcome === 'no_answer' ||
                              callLog.outcome === 'declined';
                            const subtitle =
                              callLog.outcome === 'no_answer'
                                ? 'No answer'
                                : callLog.outcome === 'missed'
                                  ? 'Missed'
                                  : callLog.outcome === 'declined'
                                    ? 'Declined'
                                    : formatCallDurationLabel(callLog.durationSeconds) || 'Ended';
                            const CallStateIcon =
                              callLog.callType === 'video'
                                ? Video
                                : isMissedOrUnanswered
                                  ? isMine
                                    ? PhoneOutgoing
                                    : PhoneMissed
                                  : isMine
                                    ? PhoneOutgoing
                                    : PhoneIncoming;
                            return (
                              <div className="min-w-[210px] space-y-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (!isGroup && conversation.other_user) {
                                      onStartCall(conversation.other_user, callLog.callType, conversation.id);
                                    }
                                  }}
                                  className="w-full flex items-center gap-3 text-left rounded-xl bg-black/[0.06] dark:bg-black/25 hover:bg-black/[0.1] p-2.5 transition-colors cursor-pointer"
                                >
                                  <div
                                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                                      isMissedOrUnanswered
                                        ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                                        : 'bg-[#087A45]/15 text-[#087A45] dark:text-emerald-400'
                                    }`}
                                  >
                                    <CallStateIcon className="w-5 h-5" />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-sm font-bold text-[#0B2348] dark:text-white leading-tight">
                                      {callLog.callType === 'video' ? 'Video call' : 'Voice call'}
                                    </p>
                                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                                      {subtitle}
                                    </p>
                                  </div>
                                </button>
                                {isMissedOrUnanswered && !isGroup && (
                                  <div className="border-t border-black/10 dark:border-white/10 pt-1.5 flex items-center justify-around gap-2">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (conversation.other_user) {
                                          onStartCall(conversation.other_user, callLog.callType, conversation.id);
                                        }
                                      }}
                                      className="text-xs font-semibold text-[#087A45] dark:text-emerald-400 hover:underline cursor-pointer"
                                    >
                                      Call back
                                    </button>
                                    {canPost && !recording && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void startVoiceRecording();
                                        }}
                                        className="text-xs font-semibold text-[#087A45] dark:text-emerald-400 hover:underline cursor-pointer"
                                      >
                                        Record voice message
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          }

                          const pollData =
                            msg.message_type === 'text' ? parsePollPayload(msg.body) : null;
                          if (pollData) {
                            const results = extractPollResults(
                              pollData,
                              msg.reactions,
                              currentUser.id
                            );
                            return (
                              <div className="min-w-[220px] max-w-xs space-y-2.5 pt-0.5">
                                <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-[#087A45] dark:text-emerald-400">
                                  <span className="inline-flex items-center gap-1">
                                    <BarChart3 className="w-3.5 h-3.5" /> Poll
                                  </span>
                                  <span className="text-slate-500 dark:text-slate-400 normal-case font-medium">
                                    {pollData.allowMultiple ? 'Select one or more' : 'Select one'}
                                  </span>
                                </div>
                                <p className="text-[14px] font-bold leading-snug text-[#0B2348] dark:text-white break-words">
                                  {pollData.question}
                                </p>
                                <div className="space-y-1.5">
                                  {results.optionStats.map((opt) => (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      disabled={Boolean(msg.local_status)}
                                      onClick={() =>
                                        void handleVotePoll(msg, opt.id, pollData.allowMultiple)
                                      }
                                      className={`relative w-full text-left rounded-xl overflow-hidden border px-3 py-2 transition-all cursor-pointer active:scale-[0.99] ${
                                        opt.votedByMe
                                          ? 'border-[#087A45] bg-white/80 dark:bg-slate-900/70'
                                          : 'border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                                      }`}
                                    >
                                      <div
                                        className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                                          opt.votedByMe
                                            ? 'bg-[#087A45]/20 dark:bg-emerald-500/25'
                                            : 'bg-slate-400/15 dark:bg-white/10'
                                        }`}
                                        style={{ width: `${opt.percent}%` }}
                                      />
                                      <div className="relative z-10 flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                          <span
                                            className={`w-4 h-4 shrink-0 flex items-center justify-center border ${
                                              pollData.allowMultiple ? 'rounded' : 'rounded-full'
                                            } ${
                                              opt.votedByMe
                                                ? 'bg-[#087A45] border-[#087A45] text-white'
                                                : 'border-slate-400 dark:border-slate-500'
                                            }`}
                                          >
                                            {opt.votedByMe && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                          </span>
                                          <span className="text-xs font-medium break-words">
                                            {opt.text}
                                          </span>
                                        </div>
                                        <span className="text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                                          {opt.count}
                                        </span>
                                      </div>
                                    </button>
                                  ))}
                                </div>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {results.uniqueVoterCount}{' '}
                                  {results.uniqueVoterCount === 1 ? 'vote' : 'votes'}
                                </p>
                              </div>
                            );
                          }

                          const lectureAnnouncement =
                            msg.message_type === 'text'
                              ? parseLectureAnnouncementMessage(msg.body)
                              : null;
                          if (lectureAnnouncement) {
                            return (
                              <div className="min-w-[235px] max-w-sm rounded-xl bg-gradient-to-br from-[#F0FAF3] via-white to-[#FEFCE8] dark:from-[#0E291C] dark:via-[#111B21] dark:to-[#1F2413] border-2 border-[#00843D] dark:border-[#10B981] p-3.5 shadow-sm space-y-3">
                                <div className="flex items-center justify-center gap-1.5 pb-2 border-b-2 border-[#EAB308] text-center">
                                  <span aria-hidden="true" className="text-base">📢📣</span>
                                  <h4 className="font-display text-xs sm:text-[13px] font-black uppercase tracking-wide text-[#007A33] dark:text-[#4ADE80] leading-snug">
                                    {lectureAnnouncement.heading}
                                  </h4>
                                  <span aria-hidden="true" className="text-base">🔊</span>
                                </div>

                                <div className="space-y-3">
                                  {lectureAnnouncement.lectures.map((lec, lIdx) => (
                                    <div
                                      key={lIdx}
                                      className="rounded-lg bg-white/90 dark:bg-black/25 border border-[#00843D]/20 dark:border-emerald-500/25 p-2.5 space-y-1.5 font-display"
                                    >
                                      {lectureAnnouncement.lectures.length > 1 && (
                                        <p className="text-[11px] font-black uppercase tracking-wider text-[#B45309] dark:text-[#FACC15]">
                                          LECTURE {lIdx + 1}
                                        </p>
                                      )}
                                      <p className="text-xs font-extrabold text-slate-900 dark:text-white leading-snug">
                                        <span className="text-[#007A33] dark:text-emerald-300">COURSE CODE: </span>
                                        {lec.courseCode}
                                      </p>
                                      <p className="text-xs font-extrabold text-slate-900 dark:text-white leading-snug">
                                        <span className="text-[#007A33] dark:text-emerald-300">COURSE TITLE: </span>
                                        {lec.courseTitle}
                                      </p>
                                      <p className="text-xs font-extrabold text-slate-900 dark:text-white leading-snug">
                                        <span className="text-[#007A33] dark:text-emerald-300">LECTURER: </span>
                                        {lec.lecturer}
                                      </p>
                                      <p className="text-xs font-extrabold text-slate-900 dark:text-white leading-snug">
                                        <span className="text-[#007A33] dark:text-emerald-300">TIME: </span>
                                        {lec.time}
                                      </p>
                                      <p className="text-xs font-extrabold text-slate-900 dark:text-white leading-snug">
                                        <span className="text-[#007A33] dark:text-emerald-300">VENUE: </span>
                                        {lec.venue}
                                      </p>
                                    </div>
                                  ))}
                                </div>

                                <div className="pt-1.5 border-t border-[#00843D]/25 dark:border-emerald-500/25 flex items-center justify-between gap-2 font-display">
                                  <span className="text-[11px] font-black uppercase tracking-wide text-[#007A33] dark:text-[#FACC15]">
                                    ANNOUNCED BY: {lectureAnnouncement.announcedBy}
                                  </span>
                                </div>
                              </div>
                            );
                          }

                          const { displayBody } = parseSilentBody(msg.body);
                          if (displayBody && msg.message_type !== 'voice') {
                            const stickerPayload = parseStickerPayload(displayBody);
                            if (stickerPayload) {
                              if (stickerPayload.dataUrl) {
                                return (
                                  <img
                                    src={stickerPayload.dataUrl}
                                    alt={stickerPayload.label}
                                    className="w-32 h-32 object-contain drop-shadow-md select-none"
                                  />
                                );
                              }
                              const builtinSt = BUILTIN_STICKERS.find((s) => s.id === stickerPayload.id);
                              return (
                                <div
                                  className="w-32 h-32 rounded-3xl flex flex-col items-center justify-center p-2.5 shadow-md border-2 border-white/90 select-none"
                                  style={{
                                    background: `linear-gradient(135deg, ${builtinSt?.bgFrom || '#006B31'}, ${builtinSt?.bgTo || '#087A45'})`,
                                  }}
                                >
                                  <span className="text-5xl leading-none drop-shadow-xs">
                                    {builtinSt?.emoji || '✨'}
                                  </span>
                                  <span className="mt-1.5 px-2 py-0.5 rounded-full bg-black/40 text-white text-[10px] font-extrabold tracking-tight text-center truncate max-w-full">
                                    {stickerPayload.label}
                                  </span>
                                </div>
                              );
                            }

                            const gifPayload = parseGifPayload(displayBody);
                            if (gifPayload) {
                              const builtinGif = BUILTIN_GIFS.find((g) => g.id === gifPayload.id);
                              return (
                                <div
                                  className="w-56 sm:w-64 rounded-xl overflow-hidden shadow-xs relative p-3.5 text-white text-center select-none"
                                  style={{
                                    background: `linear-gradient(135deg, ${builtinGif?.bgFrom || '#059669'}, ${builtinGif?.bgTo || '#10B981'})`,
                                  }}
                                >
                                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/45 text-[9px] font-black tracking-wider uppercase">
                                    GIF
                                  </span>
                                  <div className={`text-4xl py-2 gif-anim-${builtinGif?.anim || 'bounce'}`}>
                                    {builtinGif?.emoji || '🎬'}
                                  </div>
                                  <p className="font-display text-xs font-extrabold tracking-wide drop-shadow-xs">
                                    {builtinGif?.caption || gifPayload.label}
                                  </p>
                                </div>
                              );
                            }

                            const statusReply = parseStatusReplyPayload(displayBody);
                            if (statusReply) {
                              return (
                                <div className="space-y-1.5 min-w-[200px]">
                                  <div className="rounded-lg border-l-4 border-[#00A884] bg-black/[0.06] dark:bg-black/25 px-2.5 py-1.5 text-xs">
                                    <p className="font-bold text-[#087A45] dark:text-[#4ADE80] text-[11px] flex items-center gap-1">
                                      <span>{statusReply.statusOwnerName || 'Status'} · Status</span>
                                    </p>
                                    <p className="text-slate-600 dark:text-slate-300 text-xs truncate flex items-center gap-1 mt-0.5">
                                      {statusReply.statusType === 'image' && (
                                        <ImageIcon className="w-3 h-3 shrink-0 text-[#087A45]" />
                                      )}
                                      {statusReply.statusType === 'video' && (
                                        <Video className="w-3 h-3 shrink-0 text-[#087A45]" />
                                      )}
                                      <span className="truncate">{statusReply.statusExcerpt}</span>
                                    </p>
                                  </div>
                                  <p className="chat-message-text whitespace-pre-wrap break-words">
                                    <FormattedMessageText text={statusReply.replyText} mentionNames={mentionNames} />
                                  </p>
                                </div>
                              );
                            }

                            const linkCard = parseLinkCardPayload(displayBody);
                            if (linkCard) {
                              let hostname = linkCard.url;
                              try {
                                hostname = new URL(linkCard.url).hostname.replace(/^www\./, '');
                              } catch {
                                // Keep raw string
                              }
                              return (
                                <div className="space-y-1.5 min-w-[215px] max-w-xs">
                                  <a
                                    href={linkCard.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="block rounded-xl border border-[#087A45]/25 dark:border-[#00A884]/35 bg-white/85 dark:bg-black/30 hover:bg-white dark:hover:bg-black/45 p-3 transition-colors shadow-2xs"
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="w-8 h-8 rounded-lg bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-[#4ADE80] flex items-center justify-center shrink-0">
                                          <Globe className="w-4 h-4" />
                                        </span>
                                        <div className="min-w-0">
                                          <p className="text-xs font-extrabold text-[#0B2348] dark:text-white leading-snug break-words">
                                            {linkCard.heading}
                                          </p>
                                          <p className="text-[10px] font-mono text-[#087A45] dark:text-emerald-300 truncate mt-0.5">
                                            {hostname}
                                          </p>
                                        </div>
                                      </div>
                                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    </div>
                                    <p className="mt-2 text-[11px] text-[#087A45] dark:text-emerald-300 underline break-all line-clamp-2">
                                      {linkCard.url}
                                    </p>
                                  </a>
                                  {linkCard.note && (
                                    <p className="chat-message-text whitespace-pre-wrap break-words">
                                      <FormattedMessageText text={linkCard.note} mentionNames={mentionNames} />
                                    </p>
                                  )}
                                </div>
                              );
                            }

                            const emojiCount = getStandaloneEmojiCount(displayBody);
                            if (emojiCount > 0) {
                              return (
                                <p className="chat-jumbo-emojis select-text py-0.5">{displayBody.trim()}</p>
                              );
                            }
                            return (
                              <p className="chat-message-text whitespace-pre-wrap break-words">
                                <FormattedMessageText text={displayBody} mentionNames={mentionNames} />
                              </p>
                            );
                          }
                          return null;
                        })()}
                      </>
                    )}

                    {/* Emoji Reactions (excluding poll vote keys) */}
                    {msg.reactions &&
                      msg.reactions.some((r) => !isPollReaction(r.reaction)) && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {Object.entries(
                            msg.reactions
                              .filter((r) => !isPollReaction(r.reaction))
                              .reduce<Record<string, number>>((acc, r) => {
                                acc[r.reaction] = (acc[r.reaction] || 0) + 1;
                                return acc;
                              }, {})
                          ).map(([emoji, count]) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void toggleReaction(msg, emoji);
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 text-xs cursor-pointer"
                            >
                              <span>{emoji}</span>
                              <span className="text-[10px] font-mono">{count}</span>
                            </button>
                          ))}
                        </div>
                      )}

                    {/* Footer: starred, silent, edited, speaker, time, delivery ticks, select trigger */}
                    <div
                      className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${
                        isSticker
                          ? 'px-2 py-0.5 rounded-full bg-white/85 dark:bg-slate-900/80 shadow-2xs w-fit ml-auto text-slate-600 dark:text-slate-300'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {parseSilentBody(msg.body).isSilent && (
                        <BellOff className="w-3 h-3 text-slate-400" aria-label="Sent silently" />
                      )}
                      {starredIdSet.has(msg.id) && (
                        <Star className="w-3 h-3 text-amber-500 fill-amber-500" aria-label="Starred" />
                      )}
                      {msg.is_edited && <span>Edited</span>}
                      {!msg.is_deleted_for_everyone && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            speakSingleMessage(msg);
                          }}
                          aria-label="Read this message aloud"
                          title="Read this message aloud with ZACAST AI"
                          className={`p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer ${
                            isSpeakingThis ? 'text-[#087A45] dark:text-emerald-300' : ''
                          }`}
                        >
                          <Volume2 className={`w-3 h-3 ${isSpeakingThis ? 'animate-pulse' : ''}`} />
                        </button>
                      )}
                      <span>{formatTimeShort(msg.created_at)}</span>

                      {isMine && msg.local_status === 'sending' && (
                        <span className="inline-flex items-center gap-0.5 text-[#087A45] dark:text-emerald-400" title="Sending">
                          <Clock className="w-3 h-3 animate-pulse" />
                        </span>
                      )}
                      {isMine && msg.local_status === 'pending' && (
                        <span className="inline-flex items-center gap-0.5 text-amber-600" title="Queued offline">
                          <Clock className="w-3 h-3" /> Pending
                        </span>
                      )}
                      {isMine && msg.local_status === 'failed' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void flushOfflineQueue();
                          }}
                          className="inline-flex items-center gap-0.5 text-red-600 font-semibold cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" /> Retry
                        </button>
                      )}
                      {isMine && !msg.local_status && (
                        allRead ? (
                          <CheckCheck className="w-3.5 h-3.5 text-[#087A45] dark:text-emerald-400" />
                        ) : allDelivered ? (
                          <CheckCheck className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <Check className="w-3.5 h-3.5 text-slate-400" />
                        )
                      )}

                      {!msg.local_status && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectMessage(msg.id);
                          }}
                          aria-label="Select message for actions"
                          className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              </React.Fragment>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Reply / Editing Bar */}
      <AnimatePresence>
        {(replyTo || editingMsg) && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.15 }}
            className="relative z-10 flex items-center justify-between gap-3 px-4 py-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[#087A45]">
                {editingMsg ? 'Editing message' : `Replying to ${replyTo?.sender?.full_name || 'Message'}`}
              </p>
              <p className="truncate text-slate-600 dark:text-slate-300">
                {formatMessagePreview((editingMsg || replyTo)?.body, (editingMsg || replyTo)?.message_type)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTo(null);
                setEditingMsg(null);
                if (editingMsg) setComposerText('');
              }}
              className="p-1.5 text-slate-500 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3-Tab Emoji, GIF (32+) & Sticker (32+ & Custom Studio) Picker */}
      <AnimatePresence>
        {showEmojiPicker && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.15 }}
            className="relative z-20 w-full max-w-full bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-3 py-2.5 space-y-2"
          >
            {/* Top Tab Switcher: Emoji | GIFs | Stickers */}
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                {(
                  [
                    { id: 'emoji', label: 'Emoji' },
                    { id: 'gif', label: `GIFs (${BUILTIN_GIFS.length})` },
                    { id: 'sticker', label: `Stickers (${BUILTIN_STICKERS.length + customStickers.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setComposerDrawerTab(t.id);
                      setPickerSearch('');
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      composerDrawerTab === t.id
                        ? 'bg-white dark:bg-slate-900 text-[#087A45] dark:text-[#00A884] shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowEmojiPicker(false)}
                aria-label="Close picker"
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {composerDrawerTab === 'emoji' ? (
              <>
                <div className="flex items-center gap-1 overflow-x-auto pb-1">
                  {EMOJI_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveEmojiCat(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        activeEmojiCat === cat.id
                          ? 'bg-[#E6F4EC] dark:bg-emerald-950/60 text-[#087A45] dark:text-emerald-300'
                          : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{cat.icon}</span>
                      <span className="hidden sm:inline">{cat.label}</span>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-6 sm:grid-cols-8 gap-1.5 max-h-52 overflow-y-auto scroll-smooth-touch">
                  {(EMOJI_CATEGORIES.find((c) => c.id === activeEmojiCat) || EMOJI_CATEGORIES[0]).emojis.map(
                    (em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setComposerText((t) => t + em)}
                        className="h-12 flex items-center justify-center text-3xl leading-none rounded-xl hover:bg-slate-100 dark:hover:bg-[#202C33] active:scale-95 transition-transform cursor-pointer"
                      >
                        {em}
                      </button>
                    )
                  )}
                </div>
              </>
            ) : composerDrawerTab === 'gif' ? (
              <div className="space-y-2">
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Search GIFs (hello, congrats, study, funny...)"
                  className="w-full min-h-[36px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-56 overflow-y-auto scroll-smooth-touch pr-1">
                  {BUILTIN_GIFS.filter((g) => {
                    const q = pickerSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      g.caption.toLowerCase().includes(q) ||
                      g.label.toLowerCase().includes(q)
                    );
                  }).map((gif) => (
                    <button
                      key={gif.id}
                      type="button"
                      onClick={() => void handleSendGif(gif)}
                      className="relative rounded-xl p-2.5 text-white text-center cursor-pointer active:scale-95 transition-transform shadow-xs overflow-hidden"
                      style={{
                        background: `linear-gradient(135deg, ${gif.bgFrom}, ${gif.bgTo})`,
                      }}
                    >
                      <span className="absolute top-1.5 left-1.5 px-1 py-0.2 rounded bg-black/45 text-[8px] font-black uppercase">
                        GIF
                      </span>
                      <div className={`text-2xl py-1 gif-anim-${gif.anim}`}>{gif.emoji}</div>
                      <p className="text-[11px] font-extrabold truncate">{gif.caption}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="Search stickers..."
                    className="flex-1 min-h-[36px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                  <button
                    type="button"
                    onClick={() => setCustomStickerModalOpen(true)}
                    className="min-h-[36px] px-3 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Create Sticker
                  </button>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-56 overflow-y-auto scroll-smooth-touch pr-1">
                  {customStickers.map((st) => (
                    <div key={st.id} className="relative group">
                      <button
                        type="button"
                        onClick={() => void handleSendSticker(st)}
                        className="w-full aspect-square rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 flex items-center justify-center hover:scale-105 transition-transform cursor-pointer"
                      >
                        <img src={st.dataUrl} alt={st.label} className="w-full h-full object-contain" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomStickers(deleteCustomSticker(currentUser.id, st.id))}
                        aria-label="Delete custom sticker"
                        className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}

                  {BUILTIN_STICKERS.filter((s) => {
                    const q = pickerSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      s.label.toLowerCase().includes(q) ||
                      (s.subtitle || '').toLowerCase().includes(q) ||
                      s.category.toLowerCase().includes(q)
                    );
                  }).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => void handleSendSticker(st)}
                      className="rounded-2xl p-2 flex flex-col items-center justify-center text-white shadow-xs hover:scale-105 active:scale-95 transition-transform cursor-pointer"
                      style={{
                        background: `linear-gradient(135deg, ${st.bgFrom}, ${st.bgTo})`,
                      }}
                    >
                      <span className="text-3xl leading-none">{st.emoji}</span>
                      <span className="mt-1 text-[9px] font-extrabold tracking-tight text-center truncate w-full bg-black/25 rounded-full px-1">
                        {st.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* WhatsApp-style @Mention Autocomplete Sheet */}
      <AnimatePresence>
        {canPost && !recording && mentionTrigger && (filteredMentionOptions.length > 0 || isGroup) && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.14 }}
            className="relative z-30 mx-2 sm:mx-4 mb-1.5 rounded-2xl bg-white dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] shadow-xl overflow-hidden max-h-56 overflow-y-auto scroll-smooth-touch"
          >
            {isGroup && 'everyone'.includes(mentionTrigger.query.toLowerCase()) && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handlePickMention('everyone')}
                className="w-full px-3.5 py-2.5 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-[#2A3942] border-b border-slate-100 dark:border-[#2A3942] cursor-pointer"
              >
                <span className="w-8 h-8 rounded-full bg-[#087A45] dark:bg-[#00A884] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  @
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-[#0B2348] dark:text-[#E9EDEF]">@everyone</p>
                  <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">Notify all group members</p>
                </div>
              </button>
            )}
            {filteredMentionOptions.map((member) => (
              <button
                key={member.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handlePickMention(member.full_name)}
                className="w-full px-3.5 py-2 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-[#2A3942] border-b last:border-b-0 border-slate-100 dark:border-[#2A3942] cursor-pointer"
              >
                <Avatar src={member.avatar_url} name={member.full_name} size="sm" isOnline={member.is_online} showOnline />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#0B2348] dark:text-[#E9EDEF] truncate">
                    {member.full_name}
                    {member.is_lecturer && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-[#00A884] text-[10px] font-bold">
                        Lecturer
                      </span>
                    )}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-[#8696A0] font-mono truncate">
                    {formatDisplayAdmission(member.admission_number)}
                  </p>
                </div>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Highlighted Text Formatting Toolbar (Elevated floating pill so keyboard/composer controls never block it) */}
      <AnimatePresence>
        {canPost && !recording && composerSelection && composerSelection.end > composerSelection.start && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="relative z-30 mx-2 sm:mx-4 mb-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg px-3 py-2 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-1.5 overflow-x-auto">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-0.5 whitespace-nowrap">
                Format:
              </span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleApplyTextFormat('bold')}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 hover:bg-[#E6F4EC] dark:hover:bg-emerald-950/60 text-[#0B2348] dark:text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Bold className="w-3.5 h-3.5" /> Bold
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleApplyTextFormat('italic')}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 hover:bg-[#E6F4EC] dark:hover:bg-emerald-950/60 text-[#0B2348] dark:text-white text-xs italic font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Italic className="w-3.5 h-3.5" /> Italic
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleApplyTextFormat('strike')}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 hover:bg-[#E6F4EC] dark:hover:bg-emerald-950/60 text-[#0B2348] dark:text-white text-xs line-through font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Strikethrough className="w-3.5 h-3.5" /> Strike
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleApplyTextFormat('code')}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 hover:bg-[#E6F4EC] dark:hover:bg-emerald-950/60 text-[#0B2348] dark:text-white text-xs font-mono inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Code className="w-3.5 h-3.5" /> Mono
              </button>
            </div>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setComposerSelection(null)}
              aria-label="Hide formatting bar"
              className="p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Speaking Aloud Banner (single message mode) */}
      {speakingMsgId && !chatReaderActive && (
        <div className="relative z-10 flex items-center justify-between gap-2 px-4 py-1.5 bg-[#0B2348] text-white text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Volume2 className="w-3.5 h-3.5 text-emerald-300 animate-pulse" /> Reading message ({selectedAiVoice})...
          </span>
          <button
            type="button"
            onClick={stopAllAiReading}
            className="text-xs font-bold text-amber-300 hover:underline cursor-pointer"
          >
            Stop
          </button>
        </div>
      )}

      {/* Pending Scheduled Messages Bar */}
      {scheduledItems.length > 0 && (
        <div className="relative z-10 flex items-center justify-between gap-2 px-3.5 py-2 bg-[#E6F4EC] dark:bg-[#005C4B]/40 border-t border-[#087A45]/20 dark:border-[#00A884]/30 text-xs">
          <div className="min-w-0 flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-[#087A45] dark:text-[#00A884] shrink-0" />
            <span className="truncate text-[#0B2348] dark:text-[#E9EDEF] font-semibold">
              {scheduledItems.length} scheduled · Next at {formatTimeShort(scheduledItems[0].sendAt)}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const first = scheduledItems[0];
                removeScheduledMessage(currentUser.id, first.id);
                setScheduledItems(loadScheduledMessages(currentUser.id, conversation.id));
                void dispatchTextMessage(first.body, {
                  silent: first.silent,
                  replyToId: first.replyToMessageId,
                });
              }}
              className="text-[11px] font-bold text-[#087A45] dark:text-[#00A884] hover:underline cursor-pointer"
            >
              Send now
            </button>
            <button
              type="button"
              onClick={() => {
                removeScheduledMessage(currentUser.id, scheduledItems[0].id);
                setScheduledItems(loadScheduledMessages(currentUser.id, conversation.id));
              }}
              className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Quick Reply Templates Sheet (Triggered via Zap button or typing '/') */}
      <AnimatePresence>
        {canPost && !recording && quickRepliesOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.15 }}
            className="relative z-30 mx-2 sm:mx-4 mb-1.5 rounded-2xl bg-white dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] shadow-xl p-3 space-y-2.5 max-h-72 overflow-y-auto scroll-smooth-touch"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0B2348] dark:text-[#E9EDEF] inline-flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-[#087A45] dark:text-[#00A884]" /> Quick Reply Templates
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAddingQuickReply((v) => !v)}
                  className="text-[11px] font-bold text-[#087A45] dark:text-[#00A884] hover:underline cursor-pointer"
                >
                  {addingQuickReply ? 'Done' : '+ New template'}
                </button>
                <button
                  type="button"
                  onClick={() => setQuickRepliesOpen(false)}
                  className="p-1 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {addingQuickReply && (
              <div className="rounded-xl bg-slate-50 dark:bg-[#111B21] p-2.5 space-y-2 border border-slate-200 dark:border-[#2A3942]">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newQuickShortcut}
                    onChange={(e) => setNewQuickShortcut(e.target.value)}
                    placeholder="/shortcut"
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A3942] bg-white dark:bg-[#202C33] text-xs"
                  />
                  <input
                    type="text"
                    value={newQuickLabel}
                    onChange={(e) => setNewQuickLabel(e.target.value)}
                    placeholder="Label (e.g. Lab)"
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A3942] bg-white dark:bg-[#202C33] text-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newQuickText}
                    onChange={(e) => setNewQuickText(e.target.value)}
                    placeholder="Full quick reply message..."
                    className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2A3942] bg-white dark:bg-[#202C33] text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newQuickText.trim()) return;
                      setQuickReplies(
                        saveCustomQuickReply(currentUser.id, {
                          shortcut: newQuickShortcut || '/custom',
                          label: newQuickLabel || 'Custom',
                          text: newQuickText,
                        })
                      );
                      setNewQuickShortcut('');
                      setNewQuickLabel('');
                      setNewQuickText('');
                      setAddingQuickReply(false);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-[#087A45] text-white text-xs font-bold cursor-pointer shrink-0"
                  >
                    Save
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-[#2A3942]">
              {quickReplies.map((qr) => (
                <div key={qr.id} className="py-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setComposerText(qr.text);
                      setQuickRepliesOpen(false);
                      composerTextareaRef.current?.focus();
                    }}
                    className="flex-1 min-w-0 text-left hover:opacity-80 cursor-pointer"
                  >
                    <p className="text-xs font-bold text-[#087A45] dark:text-[#00A884]">
                      {qr.shortcut} · {qr.label}
                    </p>
                    <p className="text-xs text-slate-700 dark:text-[#E9EDEF] truncate">{qr.text}</p>
                  </button>
                  {!qr.isDefault && (
                    <button
                      type="button"
                      onClick={() => setQuickReplies(deleteQuickReply(currentUser.id, qr.id))}
                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Multi-line Auto-Wrapping WhatsApp-style Composer */}
      {canPost ? (
        <form
          onSubmit={handleSendText}
          className="relative z-20 flex items-end gap-1.5 sm:gap-2 px-2 sm:px-3 py-2 w-full max-w-full box-border bg-[#EFEAE2]/90 dark:bg-[#0B141A] pb-safe"
        >
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,image/*,video/*,audio/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadAttachment(f);
              e.target.value = '';
            }}
          />
          <input
            ref={imageInputRef}
            type="file"
            className="hidden"
            accept="image/*,video/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadAttachment(f);
              e.target.value = '';
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            capture="environment"
            className="hidden"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadAttachment(f, 'image');
              e.target.value = '';
            }}
          />

          {recording ? (
            <div className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3.5 min-h-[44px] rounded-full bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300">
              <span className="truncate flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse shrink-0" />
                Recording... {recordSeconds}s
              </span>
              <button
                type="button"
                onClick={stopVoiceRecording}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-red-600 text-white shrink-0 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" /> Send
              </button>
            </div>
          ) : (
            <div className="flex-1 min-w-0 flex items-end gap-0.5 rounded-3xl bg-white dark:bg-[#2A3942] border border-slate-200 dark:border-[#2A3942] px-1.5 py-1 focus-within:ring-2 focus-within:ring-[#087A45] dark:focus-within:ring-[#00A884] shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setShowChatMenu(false);
                  setShowEmojiPicker((s) => !s);
                }}
                aria-label="Emoji"
                className={`p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-[#374248] w-9 h-9 shrink-0 flex items-center justify-center cursor-pointer ${
                  showEmojiPicker
                    ? 'text-[#087A45] dark:text-[#00A884] bg-[#E6F4EC] dark:bg-[#005C4B]/40'
                    : 'text-slate-500 dark:text-[#8696A0]'
                }`}
              >
                <Smile className="w-5 h-5" />
              </button>

              <textarea
                ref={composerTextareaRef}
                rows={1}
                value={composerText}
                onChange={(e) => {
                  const val = e.target.value;
                  setComposerText(val);
                  autoResizeComposer(e.target);
                  detectMentionTrigger(val, e.target.selectionStart ?? val.length);
                  if (val === '/') {
                    setQuickRepliesOpen(true);
                  } else if (!val.startsWith('/')) {
                    if (quickRepliesOpen && !val.trim()) setQuickRepliesOpen(false);
                  }
                  emitTyping();
                }}
                onSelect={syncTextareaSelection}
                onKeyUp={(e) => {
                  syncTextareaSelection();
                  detectMentionTrigger(composerText, e.currentTarget.selectionStart ?? composerText.length);
                }}
                onMouseUp={syncTextareaSelection}
                onTouchEnd={() => setTimeout(syncTextareaSelection, 60)}
                onKeyDown={(e) => {
                  const isFinePointer =
                    typeof window !== 'undefined' &&
                    typeof window.matchMedia === 'function' &&
                    window.matchMedia('(pointer: fine)').matches;
                  if (e.key === 'Enter' && !e.shiftKey && isFinePointer) {
                    e.preventDefault();
                    void handleSendText();
                  }
                }}
                placeholder={
                  silentMode
                    ? 'Silent message...'
                    : isOnline
                      ? 'Message'
                      : 'Message (offline)'
                }
                className="chat-message-text flex-1 min-w-0 resize-none bg-transparent text-sm leading-5 py-2 px-1 text-slate-900 dark:text-[#E9EDEF] placeholder-slate-400 dark:placeholder-[#8696A0] focus:outline-none max-h-32 overflow-y-auto break-words"
              />

              {silentMode && (
                <button
                  type="button"
                  onClick={() => setSilentMode(false)}
                  title="Silent send is ON (tap to disable)"
                  aria-label="Disable silent send"
                  className="px-2 py-1 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[10px] font-bold inline-flex items-center gap-1 self-center shrink-0 cursor-pointer"
                >
                  <BellOff className="w-3 h-3" />
                  <span className="hidden sm:inline">Silent</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowEmojiPicker(false);
                  setShowChatMenu(false);
                  setShowAttachMenu((s) => !s);
                }}
                aria-label="Attach or Poll"
                className={`p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-[#374248] w-9 h-9 shrink-0 flex items-center justify-center cursor-pointer ${
                  showAttachMenu
                    ? 'text-[#087A45] dark:text-[#00A884] bg-[#E6F4EC] dark:bg-[#005C4B]/40'
                    : 'text-slate-500 dark:text-[#8696A0]'
                }`}
              >
                <Paperclip className="w-4.5 h-4.5" />
              </button>

              {composerText.trim().length === 0 ? (
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  aria-label="Take photo"
                  className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-[#374248] w-9 h-9 shrink-0 flex items-center justify-center text-slate-500 dark:text-[#8696A0] cursor-pointer"
                >
                  <Camera className="w-4.5 h-4.5" />
                </button>
              ) : (
                !editingMsg && (
                  <button
                    type="button"
                    onClick={() => setScheduleModalOpen(true)}
                    aria-label="Schedule message"
                    title="Schedule send"
                    className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-[#374248] w-9 h-9 shrink-0 flex items-center justify-center text-[#087A45] dark:text-[#00A884] cursor-pointer"
                  >
                    <Clock className="w-4.5 h-4.5" />
                  </button>
                )
              )}
            </div>
          )}

          {showAttachMenu && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setShowAttachMenu(false)}
              />
              <div className="fixed bottom-16 right-3 sm:right-auto sm:left-auto w-60 max-w-[calc(100vw-1.5rem)] max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#233138] border border-slate-200 dark:border-[#2A3942] shadow-xl py-1.5 z-40 text-xs">
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Photo / Video Gallery
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-[#007A33] dark:text-emerald-300" /> Document / File
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAttachMenu(false);
                    setEditingLinkMsg(null);
                    setLinkHeading('');
                    setLinkUrl('');
                    setLinkNote('');
                    setLinkModalOpen(true);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                >
                  <Link2 className="w-4 h-4 text-sky-600 dark:text-sky-400" /> Add Link
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAttachMenu(false);
                    setPollModalOpen(true);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                >
                  <BarChart3 className="w-4 h-4 text-amber-600" /> Create Poll
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAttachMenu(false);
                    setShowEmojiPicker(false);
                    setQuickRepliesOpen((s) => !s);
                  }}
                  aria-label="Quick replies"
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center justify-between gap-2 cursor-pointer border-t border-slate-100 dark:border-[#2A3942]"
                >
                  <span className="flex items-center gap-2.5">
                    <Zap className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Quick Replies
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">/</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSilentMode((s) => !s);
                    setShowAttachMenu(false);
                  }}
                  aria-label="Toggle silent send"
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-[#182229] flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <BellOff className={`w-4 h-4 ${silentMode ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-[#8696A0]'}`} />
                    Send Silently
                  </span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      silentMode
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {silentMode ? 'ON' : 'OFF'}
                  </span>
                </button>
                {canAnnounceLecture && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowAttachMenu(false);
                      setEditingAnnouncementMsg(null);
                      setLectureSlots([{ courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' }]);
                      setAnnouncedBy(currentUser.full_name || '');
                      setLectureModalOpen(true);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-emerald-50 dark:hover:bg-[#182229] flex items-center gap-2.5 font-bold text-[#007A33] dark:text-[#4ADE80] cursor-pointer border-t border-slate-100 dark:border-[#2A3942]"
                  >
                    <Megaphone className="w-4 h-4 text-[#00843D] dark:text-[#FACC15]" /> Lecture Announcement
                  </button>
                )}
              </div>
            </>
          )}

          {composerText.trim().length > 0 || editingMsg ? (
            <button
              type="submit"
              disabled={sending}
              aria-label="Send message"
              className="w-11 h-11 rounded-full bg-[#087A45] dark:bg-[#00A884] hover:bg-[#066337] dark:hover:bg-[#029172] disabled:opacity-60 text-white flex items-center justify-center cursor-pointer shrink-0 shadow-xs"
            >
              <Send className="w-4.5 h-4.5" />
            </button>
          ) : !recording ? (
            <button
              type="button"
              onClick={() => void startVoiceRecording()}
              aria-label="Record voice note"
              className="w-11 h-11 rounded-full bg-[#087A45] dark:bg-[#00A884] hover:bg-[#066337] dark:hover:bg-[#029172] text-white flex items-center justify-center cursor-pointer shrink-0 shadow-xs"
            >
              <Mic className="w-5 h-5" />
            </button>
          ) : null}
        </form>
      ) : (
        <div className="relative z-20 px-4 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-center text-xs text-slate-600 dark:text-slate-400">
          Only group leaders and department admins can send messages in this announcement group.
        </div>
      )}

      {/* WhatsApp-style Create Poll Modal */}
      <AnimatePresence>
        {pollModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handleSendPoll}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4 max-h-[88vh] overflow-y-auto scroll-smooth-touch"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#087A45]" /> Create Poll
                </h3>
                <button
                  type="button"
                  onClick={() => setPollModalOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  Question *
                </label>
                <input
                  type="text"
                  required
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  placeholder="Ask your classmates a question..."
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Options ({pollOptions.length}/8)
                </label>
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      required={idx < 2}
                      value={opt}
                      onChange={(e) =>
                        setPollOptions((prev) =>
                          prev.map((item, i) => (i === idx ? e.target.value : item))
                        )
                      }
                      placeholder={`Option ${idx + 1}`}
                      className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Remove option ${idx + 1}`}
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
                {pollOptions.length < 8 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((prev) => [...prev, ''])}
                    className="text-xs font-semibold text-[#087A45] hover:underline inline-flex items-center gap-1 pt-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add option
                  </button>
                )}
              </div>

              <label className="flex items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800 text-xs font-medium cursor-pointer">
                <span>Allow multiple answers</span>
                <input
                  type="checkbox"
                  checked={pollAllowMultiple}
                  onChange={(e) => setPollAllowMultiple(e.target.checked)}
                />
              </label>

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-4 h-4" /> Send Poll
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Forward Modal */}
      {forwardingMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">Forward message to</h3>
              <button type="button" onClick={() => setForwardingMsg(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto scroll-smooth-touch divide-y divide-slate-100 dark:divide-slate-800">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void handleForwardMessage(c.id)}
                  className="w-full py-2.5 px-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer truncate"
                >
                  {c.conversation_type === 'group'
                    ? c.group?.name || c.title || 'Group'
                    : c.other_user?.full_name || 'Student'}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Clean Centered Delete Message Modal (Never Clips Under Header) */}
      <AnimatePresence>
        {deleteModalMsgs && deleteModalMsgs.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4"
            >
              <div>
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white">
                  Delete {deleteModalMsgs.length > 1 ? `${deleteModalMsgs.length} messages` : 'message'}?
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Choose whether to remove {deleteModalMsgs.length > 1 ? 'these messages' : 'this message'} only for you or for everyone in the chat.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                {canDeleteForEveryoneAll(deleteModalMsgs) && (
                  <button
                    type="button"
                    onClick={() => void deleteForEveryone(deleteModalMsgs)}
                    className="w-full min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Delete for everyone
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void deleteForMe(deleteModalMsgs.map((m) => m.id))}
                  className="w-full min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-[#0B2348] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Delete for me
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteModalMsgs(null)}
                  className="w-full min-h-[40px] px-4 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Disappearing Messages Timer Modal */}
      <AnimatePresence>
        {disappearingModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                  <Timer className="w-4 h-4 text-[#087A45]" /> Disappearing messages
                </h3>
                <button
                  type="button"
                  onClick={() => setDisappearingModalOpen(false)}
                  className="p-1 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                New messages sent in this chat will disappear automatically after the selected duration.
              </p>
              <div className="space-y-1.5">
                {DISAPPEARING_OPTIONS.map((opt) => {
                  const active = disappearingSeconds === opt.seconds;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => void handleSetDisappearingSeconds(opt.seconds)}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-left text-xs font-semibold flex items-center justify-between cursor-pointer ${
                        active
                          ? 'border-[#087A45] bg-[#E6F4EC] dark:bg-emerald-950/40 text-[#087A45] dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {active && <Check className="w-4 h-4" />}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Lecture Announcement Modal (Admin / Super Admin / Lecturer — supports Creating & Editing) */}
      <AnimatePresence>
        {lectureModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handleSendLectureAnnouncement}
              className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#00843D] p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto scroll-smooth-touch font-display"
            >
              <div className="flex items-start justify-between gap-2 pb-3 border-b-2 border-[#EAB308]">
                <div className="flex items-center gap-2">
                  <span aria-hidden="true" className="text-xl">📢📣</span>
                  <div>
                    <h3 className="text-sm sm:text-base font-black text-[#007A33] dark:text-[#4ADE80] uppercase leading-tight">
                      {editingAnnouncementMsg ? 'Edit Lecture Announcement' : LECTURE_ANNOUNCEMENT_HEADING}
                    </h3>
                    <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                      {editingAnnouncementMsg
                        ? 'Update lecture details and save changes cleanly'
                        : 'Announce 1 or 2 lectures at once — published in bold to the chat'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLectureModalOpen(false);
                    setEditingAnnouncementMsg(null);
                  }}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4">
                {lectureSlots.map((slot, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-[#00843D]/25 bg-[#F4F8F5] dark:bg-slate-800/70 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-[#007A33] dark:text-[#FACC15]">
                        Lecture {idx + 1} Details
                      </span>
                      {lectureSlots.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLectureSlots((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
                        >
                          Remove Lecture {idx + 1}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-black uppercase mb-1 text-slate-700 dark:text-slate-200">
                          COURSE CODE *
                        </label>
                        <input
                          type="text"
                          required
                          value={slot.courseCode}
                          onChange={(e) =>
                            setLectureSlots((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, courseCode: e.target.value } : item))
                            )
                          }
                          placeholder="e.g. COM 221"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold uppercase focus:outline-none focus:ring-2 focus:ring-[#00843D]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-black uppercase mb-1 text-slate-700 dark:text-slate-200">
                          COURSE TITLE *
                        </label>
                        <input
                          type="text"
                          required
                          value={slot.courseTitle}
                          onChange={(e) =>
                            setLectureSlots((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, courseTitle: e.target.value } : item))
                            )
                          }
                          placeholder="e.g. Basic Fortran Programming"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#00843D]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-black uppercase mb-1 text-slate-700 dark:text-slate-200">
                          LECTURER *
                        </label>
                        <input
                          type="text"
                          required
                          value={slot.lecturer}
                          onChange={(e) =>
                            setLectureSlots((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, lecturer: e.target.value } : item))
                            )
                          }
                          placeholder="e.g. Mal. Ahmad Bello"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#00843D]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-black uppercase mb-1 text-slate-700 dark:text-slate-200">
                          TIME *
                        </label>
                        <input
                          type="text"
                          required
                          value={slot.time}
                          onChange={(e) =>
                            setLectureSlots((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, time: e.target.value } : item))
                            )
                          }
                          placeholder="e.g. 8:00 AM - 10:00 AM"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#00843D]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-black uppercase mb-1 text-slate-700 dark:text-slate-200">
                          VENUE *
                        </label>
                        <input
                          type="text"
                          required
                          value={slot.venue}
                          onChange={(e) =>
                            setLectureSlots((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, venue: e.target.value } : item))
                            )
                          }
                          placeholder="e.g. CS Hardware Lab 1"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#00843D]"
                        />
                      </div>
                    </div>
                  </div>
                ))}

                {lectureSlots.length < 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setLectureSlots((prev) => [
                        ...prev,
                        { courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' },
                      ])
                    }
                    className="w-full min-h-[40px] rounded-xl border-2 border-dashed border-[#00843D]/40 text-xs font-black text-[#007A33] dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> Add 2nd Lecture (Announce 2 Lectures Together)
                  </button>
                )}

                <div>
                  <label className="block text-[11px] font-black uppercase mb-1 text-slate-700 dark:text-slate-200">
                    ANNOUNCED BY (YOUR NAME) *
                  </label>
                  <input
                    type="text"
                    required
                    value={announcedBy}
                    onChange={(e) => setAnnouncedBy(e.target.value)}
                    placeholder="Enter name of Admin / Class Rep announcing"
                    className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#00843D]"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-[#007A33] to-[#00843D] hover:from-[#00662A] hover:to-[#007032] text-white text-sm font-black inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <Megaphone className="w-4 h-4 text-[#FACC15]" />
                {editingAnnouncementMsg ? 'Save Updated Announcement' : 'Send Bold Lecture Announcement'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add / Edit Link Box Modal */}
      <AnimatePresence>
        {linkModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              setLinkModalOpen(false);
              setEditingLinkMsg(null);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSendLinkCard}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-sky-600" />
                  {editingLinkMsg ? 'Edit Link Card' : 'Share Link in Chat'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setLinkModalOpen(false);
                    setEditingLinkMsg(null);
                  }}
                  className="p-1.5 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  Link Heading / Title *
                </label>
                <input
                  type="text"
                  required
                  value={linkHeading}
                  onChange={(e) => setLinkHeading(e.target.value)}
                  placeholder="e.g. ZACAST Portal / Lecture Slides"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  URL *
                </label>
                <input
                  type="text"
                  required
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://zacast.edu.ng"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  Note (Optional)
                </label>
                <textarea
                  rows={2}
                  value={linkNote}
                  onChange={(e) => setLinkNote(e.target.value)}
                  placeholder="Add short instructions or message..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
              </div>
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-4 h-4" /> {editingLinkMsg ? 'Save Updated Link' : 'Send Link Card'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create Custom Sticker Modal */}
      <AnimatePresence>
        {customStickerModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setCustomStickerModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                  <Palette className="w-4 h-4 text-[#087A45]" /> Create Custom Sticker
                </h3>
                <button
                  type="button"
                  onClick={() => setCustomStickerModalOpen(false)}
                  className="p-1.5 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <input
                ref={stickerFileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') setStickerImageUrl(reader.result);
                    };
                    reader.readAsDataURL(file);
                  }
                  e.target.value = '';
                }}
              />

              {/* Live Sticker Preview */}
              <div className="flex flex-col items-center gap-2 py-2 bg-slate-100 dark:bg-slate-800/70 rounded-2xl">
                <div
                  className={`w-28 h-28 flex flex-col items-center justify-center relative overflow-hidden border-4 border-white shadow-md ${
                    stickerShape === 'circle'
                      ? 'rounded-full'
                      : stickerShape === 'badge'
                        ? 'rounded-3xl'
                        : 'rounded-2xl'
                  }`}
                  style={{ backgroundColor: stickerBg }}
                >
                  {stickerImageUrl ? (
                    <img src={stickerImageUrl} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-5xl leading-none">{stickerEmoji || '🎓'}</span>
                  )}
                  {stickerText.trim() && (
                    <span className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[10px] font-bold text-center py-1 px-1 truncate">
                      {stickerText.trim()}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stickerFileInputRef.current?.click()}
                    className="text-[11px] font-bold text-[#087A45] hover:underline cursor-pointer"
                  >
                    {stickerImageUrl ? 'Change Photo' : 'Pick Photo from Gallery'}
                  </button>
                  {stickerImageUrl && (
                    <button
                      type="button"
                      onClick={() => setStickerImageUrl(null)}
                      className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
                    >
                      Use Emoji Instead
                    </button>
                  )}
                </div>
              </div>

              {!stickerImageUrl && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Quick Emoji &amp; Color
                  </label>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {['🎓', '🔥', '😂', '🤲🏾', '📚', '🎉', '❤️', '👑', '⚡', '💯'].map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setStickerEmoji(em)}
                        className={`w-9 h-9 rounded-xl text-xl flex items-center justify-center shrink-0 cursor-pointer ${
                          stickerEmoji === em ? 'bg-[#E6F4EC] ring-2 ring-[#087A45]' : 'bg-slate-100 dark:bg-slate-800'
                        }`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    {['#087A45', '#0B2348', '#B45309', '#9333EA', '#E11D48', '#0284C7'].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setStickerBg(c)}
                        className={`w-7 h-7 rounded-full cursor-pointer border-2 ${
                          stickerBg === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-1.5">
                {(['rounded', 'circle', 'badge'] as const).map((shape) => (
                  <button
                    key={shape}
                    type="button"
                    onClick={() => setStickerShape(shape)}
                    className={`py-1.5 rounded-xl text-xs font-bold capitalize border cursor-pointer ${
                      stickerShape === shape
                        ? 'border-[#087A45] bg-[#E6F4EC] text-[#087A45]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {shape}
                  </button>
                ))}
              </div>

              <input
                type="text"
                maxLength={18}
                value={stickerText}
                onChange={(e) => setStickerText(e.target.value)}
                placeholder="Optional sticker text (e.g. ZACAST Pro)"
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-[#087A45]"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveCustomSticker(false)}
                  className="min-h-[42px] rounded-xl border border-[#087A45] text-[#087A45] text-xs font-bold cursor-pointer"
                >
                  Save to Pack
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveCustomSticker(true)}
                  className="min-h-[42px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold cursor-pointer"
                >
                  Save &amp; Send
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Long-Press Message Info Modal (Read by / Delivered / Not Seen Yet) */}
      <AnimatePresence>
        {messageInfoTarget && (() => {
          const receipts = messageInfoTarget.receipts || [];
          const peerList = isGroup
            ? mentionCandidates
            : conversation.other_user
              ? [conversation.other_user]
              : [];
          const peerById = new Map<string, Profile>(peerList.map((p) => [p.id, p]));
          const readReceipts = receipts.filter(
            (r) => r.user_id !== messageInfoTarget.sender_id && Boolean(r.read_at)
          );
          const deliveredReceipts = receipts.filter(
            (r) =>
              r.user_id !== messageInfoTarget.sender_id &&
              Boolean(r.delivered_at) &&
              !r.read_at
          );
          const seenIds = new Set(readReceipts.map((r) => r.user_id));
          const deliveredOnlyIds = new Set(deliveredReceipts.map((r) => r.user_id));
          const unseenPeers = peerList.filter(
            (p) => p.id !== messageInfoTarget.sender_id && !seenIds.has(p.id)
          );
          const isVoice = messageInfoTarget.message_type === 'voice';

          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMessageInfoTarget(null)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 10 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl space-y-4 max-h-[86vh] flex flex-col"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                    <Info className="w-4 h-4 text-[#087A45]" /> Message Info
                  </h3>
                  <button
                    type="button"
                    onClick={() => setMessageInfoTarget(null)}
                    className="p-1.5 text-slate-400 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="rounded-xl bg-[#D9FDD3]/70 dark:bg-[#005C4B]/40 p-3 text-xs text-slate-800 dark:text-slate-100">
                  <p className="font-semibold truncate">
                    {formatMessagePreview(
                      parseSilentBody(messageInfoTarget.body).displayBody,
                      messageInfoTarget.message_type
                    )}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-300 mt-1">
                    Sent {formatTimeShort(messageInfoTarget.created_at)}
                  </p>
                </div>

                <div className="flex-1 overflow-y-auto space-y-3 pr-1">
                  <div>
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#087A45] dark:text-emerald-400 mb-1.5 flex items-center gap-1.5">
                      <CheckCheck className="w-3.5 h-3.5" />
                      {isVoice ? `Played / Read (${readReceipts.length})` : `Read by (${readReceipts.length})`}
                    </p>
                    {readReceipts.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">No one has read this message yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {readReceipts.map((r) => {
                          const p = peerById.get(r.user_id);
                          return (
                            <div
                              key={r.user_id}
                              className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar
                                  src={p?.avatar_url}
                                  name={p?.full_name || 'Student'}
                                  size="sm"
                                  isOnline={Boolean(p?.is_online || onlineUserIds?.has(r.user_id))}
                                  showOnline
                                />
                                <span className="text-xs font-semibold truncate">
                                  {p?.full_name || 'Member'}
                                </span>
                              </div>
                              <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                {r.read_at ? formatTimeShort(r.read_at) : 'Seen'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {deliveredReceipts.length > 0 && (
                    <div>
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                        Delivered ({deliveredReceipts.length})
                      </p>
                      <div className="space-y-1.5">
                        {deliveredReceipts.map((r) => {
                          const p = peerById.get(r.user_id);
                          return (
                            <div
                              key={r.user_id}
                              className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2"
                            >
                              <span className="text-xs font-semibold truncate">
                                {p?.full_name || 'Member'}
                              </span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {r.delivered_at ? formatTimeShort(r.delivered_at) : 'Delivered'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">
                      Not Seen Yet ({unseenPeers.length})
                    </p>
                    {unseenPeers.length === 0 ? (
                      <p className="text-xs text-[#087A45] font-semibold">Everyone in this chat has seen it.</p>
                    ) : (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {unseenPeers.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3 py-1.5"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Avatar
                                src={p.avatar_url}
                                name={p.full_name}
                                size="sm"
                                isOnline={Boolean(p.is_online || onlineUserIds?.has(p.id))}
                                showOnline
                              />
                              <span className="text-xs font-medium truncate">{p.full_name}</span>
                            </div>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {deliveredOnlyIds.has(p.id) ? 'Delivered' : 'Pending'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Report Modal */}
      {reportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSubmitReport}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3"
          >
            <h3 className="text-sm font-bold text-[#007A33] dark:text-white">Report to Admins</h3>
            <textarea
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
              required
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-2.5 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                Submit Report
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Schedule Send Modal */}
      <AnimatePresence>
        {scheduleModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setScheduleModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 shadow-xl space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Schedule Message
                </h3>
                <button
                  type="button"
                  onClick={() => setScheduleModalOpen(false)}
                  className="p-1 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                {[
                  { label: 'In 15 minutes', date: new Date(Date.now() + 15 * 60 * 1000) },
                  { label: 'In 1 hour', date: new Date(Date.now() + 60 * 60 * 1000) },
                  {
                    label: 'Tonight 8:00 PM',
                    date: (() => {
                      const d = new Date();
                      d.setHours(20, 0, 0, 0);
                      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
                      return d;
                    })(),
                  },
                  {
                    label: 'Tomorrow 8:00 AM',
                    date: (() => {
                      const d = new Date();
                      d.setDate(d.getDate() + 1);
                      d.setHours(8, 0, 0, 0);
                      return d;
                    })(),
                  },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleScheduleSend(opt.date)}
                    className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-[#2A3942] hover:bg-[#E6F4EC] dark:hover:bg-[#202C33] text-left text-xs font-semibold text-[#0B2348] dark:text-[#E9EDEF] flex items-center justify-between cursor-pointer"
                  >
                    <span>{opt.label}</span>
                    <span className="text-[11px] text-slate-500">
                      {opt.date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-[#222D34] space-y-2">
                <label className="block text-[11px] font-semibold text-slate-500">
                  Or pick custom date &amp; time
                </label>
                <input
                  type="datetime-local"
                  value={customScheduleAt}
                  onChange={(e) => setCustomScheduleAt(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = new Date(customScheduleAt);
                    if (Number.isNaN(parsed.getTime())) return;
                    handleScheduleSend(parsed);
                  }}
                  className="w-full min-h-[42px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold cursor-pointer"
                >
                  Schedule Custom Time
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Per-Chat Secret PIN Lock Modal */}
      <AnimatePresence>
        {chatLockModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setChatLockModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                if (!/^\d{4}$/.test(chatLockPinInput)) {
                  setErrorMsg('Enter a valid 4-digit PIN.');
                  return;
                }
                lockChatWithPin(currentUser.id, conversation.id, chatLockPinInput);
                setChatLocked(true);
                setChatLockModalOpen(false);
                window.dispatchEvent(new Event('zacast-chat-locks-updated'));
                setErrorMsg('Chat locked! A 4-digit PIN is now required to open this conversation.');
              }}
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Lock This Chat
                </h3>
                <button
                  type="button"
                  onClick={() => setChatLockModalOpen(false)}
                  className="p-1 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8696A0]">
                Choose a 4-digit PIN to hide message previews and protect this chat.
              </p>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                pattern="\d{4}"
                required
                autoFocus
                value={chatLockPinInput}
                onChange={(e) => setChatLockPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                aria-label="Set 4-digit chat PIN"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-base tracking-[0.45em] text-center font-mono"
              />
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold cursor-pointer"
              >
                Enable Chat Lock
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      <DocumentPreviewModal
        doc={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
};
