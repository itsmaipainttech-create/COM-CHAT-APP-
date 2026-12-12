import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  FileText,
  Forward,
  Image as ImageIcon,
  Mic,
  MoreVertical,
  Paperclip,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Square,
  Trash2,
  UserX,
  Video,
  Volume2,
  VolumeX,
  X,
  AlertCircle,
  Download,
  RefreshCw,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  formatFileSize,
  formatTimeShort,
  isAllowedChatFile,
  supabase,
  triggerRemotePush,
} from '../lib/supabase';
import {
  batchSignStorageUrls,
  compressImageForFastUpload,
  getCachedSignedUrl,
  signSingleStorageUrl,
} from '../lib/mediaSpeed';
import {
  enqueueOutgoingMessage,
  loadQueuedMessages,
  removeQueuedMessage,
  updateQueuedMessageStatus,
} from '../lib/offlineQueue';
import type {
  AppRole,
  ConversationSummary,
  MessageAttachment,
  MessageRecord,
  Profile,
} from '../types/database';
import { Avatar } from './Avatar';

interface ChatRoomProps {
  conversation: ConversationSummary;
  currentUser: Profile;
  globalRole: AppRole;
  isOnline: boolean;
  conversations: ConversationSummary[];
  onBack?: () => void;
  onStartCall: (targetUser: Profile, callType: 'voice' | 'video', conversationId: string) => void;
  onOpenGroupInfo?: (groupId: string) => void;
  onRefreshConversations: () => void;
}

const PAGE_SIZE = 30;
const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '🔥'];

export const ChatRoom: React.FC<ChatRoomProps> = ({
  conversation,
  currentUser,
  globalRole,
  isOnline,
  conversations,
  onBack,
  onStartCall,
  onOpenGroupInfo,
  onRefreshConversations,
}) => {
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<MessageRecord | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageRecord | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<MessageRecord | null>(null);
  const [activeMenuMsgId, setActiveMenuMsgId] = useState<string | null>(null);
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

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const isGroup = conversation.conversation_type === 'group';
  const chatTitle = isGroup
    ? conversation.group?.name || conversation.title || 'Group Chat'
    : conversation.other_user?.full_name || 'Student';

  const canPost = useMemo(() => {
    if (!isGroup || !conversation.group?.is_announcement_group) return true;
    if (globalRole === 'super_admin' || globalRole === 'admin') return true;
    return conversation.group?.my_group_role === 'leader';
  }, [isGroup, conversation.group, globalRole]);

  const canPinOrModerate = useMemo(() => {
    if (globalRole === 'super_admin' || globalRole === 'admin') return true;
    return isGroup && conversation.group?.my_group_role === 'leader';
  }, [globalRole, isGroup, conversation.group]);

  const refreshConvTimerRef = useRef<number | null>(null);
  const debouncedRefreshConversations = useCallback(() => {
    if (refreshConvTimerRef.current) window.clearTimeout(refreshConvTimerRef.current);
    refreshConvTimerRef.current = window.setTimeout(() => {
      onRefreshConversations();
    }, 350);
  }, [onRefreshConversations]);

  useEffect(() => {
    return () => {
      if (refreshConvTimerRef.current) window.clearTimeout(refreshConvTimerRef.current);
    };
  }, []);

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

    const resolved = await batchSignStorageUrls('chat-media', paths, 3600);
    if (Object.keys(resolved).length > 0) {
      setSignedUrls((prev) => ({ ...prev, ...resolved }));
    }
  }, []);

  const loadMessages = useCallback(
    async (beforeIso?: string) => {
      if (!beforeIso) setLoading(true);
      else setLoadingOlder(true);
      setErrorMsg(null);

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

        if (conversation.member_state?.cleared_at) {
          query = query.gt('created_at', conversation.member_state.cleared_at);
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
        const queued = loadQueuedMessages()
          .filter((q) => q.conversationId === conversation.id)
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

        if (!beforeIso) {
          setMessages([...fetched, ...queued]);
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'auto' }), 60);
        } else {
          setMessages((prev) => [...fetched, ...prev]);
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
          await supabase.from('message_receipts').upsert(
            unreadIncomingIds.map((id) => ({
              message_id: id,
              user_id: currentUser.id,
              delivered_at: nowIso,
              read_at: nowIso,
            })),
            { onConflict: 'message_id,user_id' }
          );
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load messages.');
      } finally {
        setLoading(false);
        setLoadingOlder(false);
      }
    },
    [conversation.id, conversation.member_state?.cleared_at, currentUser, isOnline, resolveAttachmentUrls]
  );

  // Flush queued messages when back online
  const flushOfflineQueue = useCallback(async () => {
    if (!isOnline) return;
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
  }, [conversation.id, isOnline, loadMessages, onRefreshConversations]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    if (isOnline) {
      void flushOfflineQueue();
    }
  }, [isOnline, flushOfflineQueue]);

  // Incremental Realtime messages, reactions, receipts, and typing broadcast
  useEffect(() => {
    const channel = supabase
      .channel(`chat:${conversation.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversation.id}` },
        async (payload) => {
          const inserted = payload.new as { id?: string; client_msg_id?: string | null; sender_id?: string };
          if (!inserted?.id) return;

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
            await resolveAttachmentUrls([msgRecord]);
            setMessages((prev) => {
              const idx = prev.findIndex(
                (m) =>
                  m.id === msgRecord.id ||
                  (msgRecord.client_msg_id && (m.client_msg_id === msgRecord.client_msg_id || m.id === msgRecord.client_msg_id))
              );
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = msgRecord;
                return copy;
              }
              return [...prev, msgRecord];
            });

            if (msgRecord.sender_id !== currentUser.id && isOnline) {
              const nowIso = new Date().toISOString();
              void supabase.from('message_receipts').upsert(
                {
                  message_id: msgRecord.id,
                  user_id: currentUser.id,
                  delivered_at: nowIso,
                  read_at: nowIso,
                },
                { onConflict: 'message_id,user_id' }
              );
            }
            setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 30);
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
          if (!msgId) return;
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
        setTimeout(() => {
          setTypingUsers((prev) => prev.filter((n) => n !== name));
        }, 2600);
      })
      .subscribe();

    typingChannelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      typingChannelRef.current = null;
    };
  }, [conversation.id, currentUser.id, debouncedRefreshConversations, isOnline, resolveAttachmentUrls]);

  const emitTyping = () => {
    if (!typingChannelRef.current || !isOnline) return;
    void typingChannelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUser.id, name: currentUser.full_name },
    });
  };

  const handleSendText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = composerText.trim();
    if (!trimmed || !canPost) return;

    if (editingMsg) {
      const targetId = editingMsg.id;
      const editedAt = new Date().toISOString();
      setEditingMsg(null);
      setComposerText('');
      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetId ? { ...m, body: trimmed, is_edited: true, edited_at: editedAt } : m
        )
      );
      const { error } = await supabase
        .from('messages')
        .update({ body: trimmed, is_edited: true, edited_at: editedAt })
        .eq('id', targetId)
        .eq('sender_id', currentUser.id);
      if (error) {
        setErrorMsg(error.message);
        void loadMessages();
      }
      return;
    }

    const clientMsgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    setComposerText('');
    const currentReply = replyTo;
    setReplyTo(null);
    setShowEmojiPicker(false);

    const optimisticMsg: MessageRecord = {
      id: clientMsgId,
      conversation_id: conversation.id,
      sender_id: currentUser.id,
      message_type: 'text',
      body: trimmed,
      reply_to_message_id: currentReply?.id || null,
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

    // Instant optimistic render before network call finishes
    setMessages((prev) => [...prev, optimisticMsg]);
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);

    if (!isOnline) {
      enqueueOutgoingMessage({
        clientMsgId,
        conversationId: conversation.id,
        senderId: currentUser.id,
        body: trimmed,
        replyToMessageId: currentReply?.id || null,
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
          body: trimmed,
          reply_to_message_id: currentReply?.id || null,
          client_msg_id: clientMsgId,
        })
        .select(
          `*,
           sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number)`
        )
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

      // Trigger remote push (non-blocking)
      if (!isGroup && conversation.other_user) {
        void triggerRemotePush({
          recipientIds: [conversation.other_user.id],
          title: currentUser.full_name,
          body: trimmed.slice(0, 120),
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
        body: trimmed,
        replyToMessageId: currentReply?.id || null,
        createdAt: nowIso,
      });
      updateQueuedMessageStatus(clientMsgId, 'failed', err instanceof Error ? err.message : 'Send failed');
      setMessages((prev) =>
        prev.map((m) => (m.id === clientMsgId ? { ...m, local_status: 'failed' } : m))
      );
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

    setSending(true);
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

    // Show optimistic media bubble immediately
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

    try {
      const file = msgType === 'image' ? await compressImageForFastUpload(rawFile) : rawFile;
      const ext = file.name.split('.').pop() || 'bin';
      const storagePath = `${conversation.id}/${currentUser.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

      const { error: uploadErr } = await supabase.storage.from('chat-media').upload(storagePath, file, {
        contentType: file.type || 'application/octet-stream',
        cacheControl: '3600',
      });
      if (uploadErr) throw uploadErr;

      const { data: insertedMsg, error: msgErr } = await supabase
        .from('messages')
        .insert({
          conversation_id: conversation.id,
          sender_id: currentUser.id,
          message_type: msgType,
          body: msgType === 'voice' ? 'Voice message' : file.name,
          reply_to_message_id: currentReply?.id || null,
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

      const signed = await signSingleStorageUrl('chat-media', storagePath, 3600);
      if (signed) {
        setSignedUrls((prev) => ({ ...prev, [storagePath]: signed }));
      }

      const realMsg: MessageRecord = {
        ...(insertedMsg as MessageRecord),
        attachments: insertedAtt ? [insertedAtt as MessageAttachment] : [],
        reactions: [],
        receipts: [],
      };
      setMessages((prev) => prev.map((m) => (m.id === tempId ? realMsg : m)));
      debouncedRefreshConversations();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setErrorMsg(err instanceof Error ? err.message : 'Attachment upload failed.');
    } finally {
      URL.revokeObjectURL(localPreviewUrl);
      setSending(false);
    }
  };

  const startVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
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

  const toggleReaction = async (message: MessageRecord, emoji: string) => {
    setActiveMenuMsgId(null);
    const existing = message.reactions?.find(
      (r) => r.user_id === currentUser.id && r.reaction === emoji
    );
    if (existing) {
      await supabase.from('message_reactions').delete().eq('id', existing.id);
    } else {
      await supabase.from('message_reactions').insert({
        message_id: message.id,
        user_id: currentUser.id,
        reaction: emoji,
      });
    }
    void loadMessages();
  };

  const deleteForMe = async (messageId: string) => {
    setActiveMenuMsgId(null);
    await supabase.from('message_hidden_for').upsert({
      message_id: messageId,
      user_id: currentUser.id,
    });
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  const deleteForEveryone = async (message: MessageRecord) => {
    setActiveMenuMsgId(null);
    const ageMinutes = (Date.now() - new Date(message.created_at).getTime()) / 60000;
    const isAdmin = globalRole === 'super_admin' || globalRole === 'admin';
    if (!isAdmin && (message.sender_id !== currentUser.id || ageMinutes > 60)) {
      setErrorMsg('You can only delete your own messages for everyone within 60 minutes.');
      return;
    }
    await supabase
      .from('messages')
      .update({ is_deleted_for_everyone: true, deleted_at: new Date().toISOString(), body: null })
      .eq('id', message.id);
    void loadMessages();
  };

  const handlePinMessage = async (messageId: string) => {
    setActiveMenuMsgId(null);
    if (!conversation.group?.id) return;
    await supabase.from('groups').update({ pinned_message_id: messageId }).eq('id', conversation.group.id);
    onRefreshConversations();
  };

  const handleForwardMessage = async (targetConvId: string) => {
    if (!forwardingMsg) return;
    await supabase.from('messages').insert({
      conversation_id: targetConvId,
      sender_id: currentUser.id,
      message_type: 'text',
      body: forwardingMsg.body || '[Forwarded media]',
      forwarded_from_message_id: forwardingMsg.id,
    });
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
    await supabase
      .from('conversation_members')
      .update({ cleared_at: new Date().toISOString() })
      .eq('conversation_id', conversation.id)
      .eq('user_id', currentUser.id);
    setMessages([]);
    onRefreshConversations();
  };

  const handleBlockUser = async () => {
    setShowChatMenu(false);
    if (!conversation.other_user) return;
    await supabase.from('blocked_users').upsert({
      blocker_id: currentUser.id,
      blocked_id: conversation.other_user.id,
    });
    setErrorMsg(`${conversation.other_user.full_name} has been blocked.`);
    onRefreshConversations();
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    await supabase.from('reports').insert({
      reporter_id: currentUser.id,
      reported_user_id: isGroup ? null : conversation.other_user?.id || null,
      group_id: isGroup ? conversation.group?.id || null : null,
      reason: reportReason,
      details: `Reported from conversation ${conversation.id}`,
    });
    setReportModalOpen(false);
    setErrorMsg('Report submitted to department administrators for review.');
  };

  const pinnedMessage = useMemo(
    () => messages.find((m) => m.id === conversation.group?.pinned_message_id),
    [messages, conversation.group?.pinned_message_id]
  );

  const visibleMessages = useMemo(() => {
    if (!searchQuery.trim()) return messages;
    const q = searchQuery.toLowerCase();
    return messages.filter((m) => (m.body || '').toLowerCase().includes(q));
  }, [messages, searchQuery]);

  const isMuted =
    conversation.member_state?.muted_until &&
    new Date(conversation.member_state.muted_until).getTime() > Date.now();

  return (
    <div className="flex flex-col h-full bg-[#EFEAE2] dark:bg-[#0D141E] relative overflow-hidden">
      {/* Subtle centered ZACAST watermark behind messages */}
      <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0">
        <img
          src={`${import.meta.env.BASE_URL}zacast-logo.png`}
          alt=""
          aria-hidden="true"
          className="w-64 h-64 object-contain opacity-[0.04] dark:opacity-[0.05]"
        />
      </div>

      {/* Chat Header */}
      <header className="relative z-20 flex items-center justify-between gap-2 px-3 sm:px-4 h-14 bg-[#087A45] dark:bg-[#0B2348] text-white shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to chats"
              className="p-2 -ml-1 rounded-full hover:bg-white/10 min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isGroup && conversation.group?.id && onOpenGroupInfo) {
                onOpenGroupInfo(conversation.group.id);
              }
            }}
            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
          >
            <Avatar
              src={isGroup ? conversation.group?.avatar_url : conversation.other_user?.avatar_url}
              name={chatTitle}
              size="sm"
              isOnline={conversation.other_user?.is_online}
              showOnline={!isGroup}
            />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate leading-tight">{chatTitle}</h2>
              <p className="text-[11px] text-white/85 truncate leading-tight mt-0.5">
                {typingUsers.length > 0
                  ? `${typingUsers[0]} is typing...`
                  : isGroup
                    ? `${conversation.group?.member_count ?? 1} members${
                        conversation.group?.is_announcement_group ? ' · Announcements' : ''
                      }`
                    : conversation.other_user?.is_online
                      ? 'Online'
                      : conversation.other_user?.last_seen_at
                        ? `Last seen ${formatTimeShort(conversation.other_user.last_seen_at)}`
                        : conversation.other_user?.admission_number || 'CS Department'}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isGroup && conversation.other_user && (
            <>
              <button
                type="button"
                onClick={() => onStartCall(conversation.other_user!, 'voice', conversation.id)}
                aria-label="Start voice call"
                className="p-2 rounded-full hover:bg-white/10 min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
              >
                <Phone className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onStartCall(conversation.other_user!, 'video', conversation.id)}
                aria-label="Start video call"
                className="p-2 rounded-full hover:bg-white/10 min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
              >
                <Video className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setSearchOpen((s) => !s)}
            aria-label="Search messages"
            className="p-2 rounded-full hover:bg-white/10 min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowChatMenu((s) => !s)}
              aria-label="Chat options"
              className="p-2 rounded-full hover:bg-white/10 min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {showChatMenu && (
              <div className="absolute right-0 mt-1 w-48 rounded-xl bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-lg py-1 z-30 text-xs">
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
            )}
          </div>
        </div>
      </header>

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
            <span className="truncate">{pinnedMessage.body || '[Attachment]'}</span>
          </div>
          {canPinOrModerate && (
            <button
              type="button"
              onClick={() => void supabase.from('groups').update({ pinned_message_id: null }).eq('id', conversation.group!.id).then(onRefreshConversations)}
              className="text-slate-500 hover:text-slate-800 p-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="relative z-10 flex items-center justify-between gap-2 px-4 py-2 bg-red-50 dark:bg-red-950/60 text-xs text-red-700 dark:text-red-300 border-b border-red-200 dark:border-red-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Message List */}
      <div className="relative z-10 flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-2.5">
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
                  className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`group relative max-w-[82%] sm:max-w-[68%] rounded-2xl px-3.5 py-2 shadow-2xs transition-opacity ${
                      msg.local_status === 'sending' ? 'opacity-90' : ''
                    } ${
                      isMine
                        ? 'bg-[#D9FDD3] dark:bg-[#0B3B2B] text-slate-900 dark:text-slate-100 rounded-tr-xs'
                        : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-tl-xs'
                    }`}
                  >
                    {/* Sender Name in Groups */}
                    {isGroup && !isMine && (
                      <p className="text-[11px] font-bold text-[#087A45] dark:text-emerald-400 mb-0.5">
                        {msg.sender?.full_name || 'Member'}
                      </p>
                    )}

                    {/* Forwarded label */}
                    {msg.forwarded_from_message_id && (
                      <p className="text-[11px] italic text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1">
                        <Forward className="w-3 h-3" /> Forwarded
                      </p>
                    )}

                    {/* Reply preview */}
                    {replyTarget && (
                      <div className="mb-1.5 rounded-lg bg-black/5 dark:bg-white/10 px-2.5 py-1.5 text-xs">
                        <p className="font-semibold text-[#0B2348] dark:text-emerald-300 text-[11px]">
                          {replyTarget.sender?.full_name || 'Reply'}
                        </p>
                        <p className="truncate text-slate-600 dark:text-slate-300">
                          {replyTarget.is_deleted_for_everyone ? 'Deleted message' : replyTarget.body || '[Media]'}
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
                              <a key={att.id} href={url} target="_blank" rel="noreferrer" className="block mb-1.5">
                                <img
                                  src={url}
                                  alt={att.file_name}
                                  className="rounded-xl max-h-64 w-auto object-cover"
                                />
                              </a>
                            );
                          }
                          if (att.mime_type?.startsWith('video/') && url) {
                            return (
                              <video key={att.id} src={url} controls className="rounded-xl max-h-64 w-full mb-1.5" />
                            );
                          }
                          if ((att.mime_type?.startsWith('audio/') || msg.message_type === 'voice') && url) {
                            return (
                              <audio key={att.id} src={url} controls className="max-w-[240px] h-9 mb-1" />
                            );
                          }
                          return (
                            <a
                              key={att.id}
                              href={url || '#'}
                              target="_blank"
                              rel="noreferrer"
                              download={att.file_name}
                              className="flex items-center gap-2.5 p-2 rounded-xl bg-black/5 dark:bg-white/10 mb-1.5 hover:bg-black/10 transition-colors"
                            >
                              <FileText className="w-5 h-5 text-[#0B2348] dark:text-emerald-300 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium truncate">{att.file_name}</p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {formatFileSize(att.file_size_bytes)}
                                </p>
                              </div>
                              <Download className="w-4 h-4 shrink-0 text-slate-500" />
                            </a>
                          );
                        })}

                        {/* Text Body */}
                        {msg.body && msg.message_type !== 'voice' && (
                          <p className="text-[14px] leading-relaxed whitespace-pre-wrap break-words">
                            {msg.body}
                          </p>
                        )}
                      </>
                    )}

                    {/* Reactions */}
                    {msg.reactions && msg.reactions.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {Object.entries(
                          msg.reactions.reduce<Record<string, number>>((acc, r) => {
                            acc[r.reaction] = (acc[r.reaction] || 0) + 1;
                            return acc;
                          }, {})
                        ).map(([emoji, count]) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void toggleReaction(msg, emoji)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 text-xs cursor-pointer"
                          >
                            <span>{emoji}</span>
                            <span className="text-[10px] font-mono">{count}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Footer: edited, time, delivery ticks, action button */}
                    <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                      {msg.is_edited && <span>Edited</span>}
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
                          onClick={() => void flushOfflineQueue()}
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

                      {!msg.local_status && !msg.is_deleted_for_everyone && (
                        <button
                          type="button"
                          onClick={() => setActiveMenuMsgId(activeMenuMsgId === msg.id ? null : msg.id)}
                          aria-label="Message actions"
                          className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Message Actions Menu */}
                    {activeMenuMsgId === msg.id && (
                      <div
                        className={`absolute ${
                          isMine ? 'right-0' : 'left-0'
                        } bottom-full mb-1 w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg p-1.5 z-30 text-xs`}
                      >
                        <div className="flex items-center justify-around pb-1.5 mb-1 border-b border-slate-100 dark:border-slate-800">
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => void toggleReaction(msg, em)}
                              className="p-1 text-base hover:scale-125 transition-transform cursor-pointer"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTo(msg);
                            setActiveMenuMsgId(null);
                          }}
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                        >
                          <Reply className="w-3.5 h-3.5" /> Reply
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setForwardingMsg(msg);
                            setActiveMenuMsgId(null);
                          }}
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                        >
                          <Forward className="w-3.5 h-3.5" /> Forward
                        </button>
                        {msg.body && (
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(msg.body || '');
                              setActiveMenuMsgId(null);
                            }}
                            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" /> Copy text
                          </button>
                        )}
                        {isMine && msg.message_type === 'text' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsg(msg);
                              setComposerText(msg.body || '');
                              setActiveMenuMsgId(null);
                            }}
                            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit message
                          </button>
                        )}
                        {canPinOrModerate && (
                          <button
                            type="button"
                            onClick={() => void handlePinMessage(msg.id)}
                            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                          >
                            <Pin className="w-3.5 h-3.5" /> Pin in group
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteForMe(msg.id)}
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete for me
                        </button>
                        {(isMine || globalRole === 'super_admin' || globalRole === 'admin') && (
                          <button
                            type="button"
                            onClick={() => void deleteForEveryone(msg)}
                            className="w-full px-2.5 py-2 rounded-lg text-left text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete for everyone
                          </button>
                        )}
                      </div>
                    )}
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
            <div className="min-w-0">
              <p className="font-semibold text-[#087A45]">
                {editingMsg ? 'Editing message' : `Replying to ${replyTo?.sender?.full_name || 'Message'}`}
              </p>
              <p className="truncate text-slate-600 dark:text-slate-300">
                {(editingMsg || replyTo)?.body || '[Media attachment]'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTo(null);
                setEditingMsg(null);
                if (editingMsg) setComposerText('');
              }}
              className="p-1.5 text-slate-500 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Emoji Quick Picker */}
      <AnimatePresence>
        {showEmojiPicker && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.15 }}
            className="relative z-20 flex flex-wrap gap-2 px-4 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800"
          >
            {['😊', '😂', '❤️', '👍', '🙏', '🔥', '👏', '🎓', '💻', '📚', '✅', '⚡'].map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setComposerText((t) => t + em)}
                className="text-xl p-1 hover:scale-110 active:scale-95 transition-transform cursor-pointer"
              >
                {em}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Composer */}
      {canPost ? (
        <form
          onSubmit={handleSendText}
          className="relative z-20 flex items-end gap-2 px-3 py-2.5 bg-[#F4F6F8] dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 pb-safe"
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

          <button
            type="button"
            onClick={() => setShowEmojiPicker((s) => !s)}
            aria-label="Emoji"
            className="p-2.5 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer"
          >
            <Smile className="w-5 h-5" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowAttachMenu((s) => !s)}
              aria-label="Attach file"
              className="p-2.5 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer"
            >
              <Paperclip className="w-5 h-5" />
            </button>
            {showAttachMenu && (
              <div className="absolute bottom-14 left-0 w-44 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg py-1.5 z-30 text-xs">
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-2.5 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-[#087A45]" /> Photo / Video
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-2.5 cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-[#0B2348] dark:text-blue-300" /> Document / File
                </button>
              </div>
            )}
          </div>

          {recording ? (
            <div className="flex-1 flex items-center justify-between px-4 min-h-[44px] rounded-full bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300">
              <span>Recording voice note... {recordSeconds}s</span>
              <button
                type="button"
                onClick={stopVoiceRecording}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-red-600 text-white cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" /> Send
              </button>
            </div>
          ) : (
            <input
              type="text"
              value={composerText}
              onChange={(e) => {
                setComposerText(e.target.value);
                emitTyping();
              }}
              placeholder={isOnline ? 'Type a message...' : 'Type a message (queued offline)...'}
              className="flex-1 min-h-[44px] px-4 py-2 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
            />
          )}

          {composerText.trim().length > 0 || editingMsg ? (
            <button
              type="submit"
              disabled={sending}
              aria-label="Send message"
              className="min-w-[44px] min-h-[44px] rounded-full bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white flex items-center justify-center cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          ) : !recording ? (
            <button
              type="button"
              onClick={() => void startVoiceRecording()}
              aria-label="Record voice note"
              className="min-w-[44px] min-h-[44px] rounded-full bg-[#0B2348] hover:bg-[#133468] text-white flex items-center justify-center cursor-pointer shrink-0"
            >
              <Mic className="w-4 h-4" />
            </button>
          ) : null}
        </form>
      ) : (
        <div className="relative z-20 px-4 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-center text-xs text-slate-600 dark:text-slate-400">
          Only group leaders and department admins can send messages in this announcement group.
        </div>
      )}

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
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void handleForwardMessage(c.id)}
                  className="w-full py-2.5 px-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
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

      {/* Report Modal */}
      {reportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSubmitReport}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3"
          >
            <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">Report to Admins</h3>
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
    </div>
  );
};
