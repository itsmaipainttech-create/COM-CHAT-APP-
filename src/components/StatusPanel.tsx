import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Clock,
  Eye,
  Heart,
  Image as ImageIcon,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  Share2,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { formatTimeShort, supabase } from '../lib/supabase';
import { extractSupabaseErrorMessage } from '../lib/validation';
import {
  batchSignStorageUrls,
  compressStatusImageFast,
  signSingleStorageUrl,
} from '../lib/mediaSpeed';
import { QUICK_REACTION_EMOJIS } from '../lib/emojiCatalog';
import type { Profile, StatusPrivacy, StatusRecord } from '../types/database';
import { Avatar } from './Avatar';

interface StatusPanelProps {
  currentUser: Profile;
  allProfiles: Profile[];
  onStatusesChanged?: (activeUserIds: string[]) => void;
}

const BG_SWATCHES = ['#00843D', '#005F2B', '#0B2348', '#7C2D12', '#4C1D95'];
const MAX_STATUS_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_STATUS_IMAGE_BYTES = 15 * 1024 * 1024;
const STATUS_CACHE_PREFIX = 'zacast_cache_statuses_v1_';

export function isStatusActive(status: Pick<StatusRecord, 'expires_at'>, nowMs = Date.now()): boolean {
  const expMs = new Date(status.expires_at).getTime();
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function formatStatusExpiryRemaining(expiresAt: string, nowMs = Date.now()): string {
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  if (diffMs <= 0) return 'Expired';
  const totalMinutes = Math.ceil(diffMs / 60000);
  if (totalMinutes < 60) return `${totalMinutes}m left`;
  const hours = Math.floor(totalMinutes / 60);
  return `${hours}h left`;
}

function getPrivacyLabel(privacy: StatusPrivacy): string {
  if (privacy === 'contacts') return 'My contacts';
  if (privacy === 'selected') return 'Selected';
  return 'Department';
}

export const StatusPanel: React.FC<StatusPanelProps> = ({
  currentUser,
  allProfiles,
  onStatusesChanged,
}) => {
  const [statuses, setStatuses] = useState<StatusRecord[]>(() => {
    try {
      const raw = localStorage.getItem(`${STATUS_CACHE_PREFIX}${currentUser.id}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as StatusRecord[];
      return parsed.filter((s) => isStatusActive(s));
    } catch {
      return [];
    }
  });
  const [mutedIds, setMutedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(statuses.length === 0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // WhatsApp-style "My status" management screen
  const [showMyStatusView, setShowMyStatusView] = useState(false);
  const [myStatusActionTarget, setMyStatusActionTarget] = useState<StatusRecord | null>(null);

  // Create status modal
  const [createOpen, setCreateOpen] = useState(false);
  const [statusType, setStatusType] = useState<'text' | 'image' | 'video'>('text');
  const [textContent, setTextContent] = useState('');
  const [bgColor, setBgColor] = useState(BG_SWATCHES[0]);
  const [caption, setCaption] = useState('');
  const [privacy, setPrivacy] = useState<StatusPrivacy>('everyone');
  const [selectedAudience, setSelectedAudience] = useState<string[]>([]);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Viewer modal
  const [activeViewer, setActiveViewer] = useState<StatusRecord | null>(null);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoPaused, setVideoPaused] = useState(false);
  const [viewerNotice, setViewerNotice] = useState<string | null>(null);
  const [viewersList, setViewersList] = useState<
    Array<{ viewer_id: string; viewed_at: string; profile?: Profile }>
  >([]);

  const previewUrlsRef = useRef<string[]>([]);
  const viewerVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    return () => {
      for (const u of previewUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
      previewUrlsRef.current = [];
    };
  }, []);

  const purgeOwnExpiredStatuses = useCallback(async () => {
    try {
      const nowIso = new Date().toISOString();
      const { data: expiredOwn } = await supabase
        .from('statuses')
        .select('id, storage_path')
        .eq('user_id', currentUser.id)
        .lte('expires_at', nowIso);

      if (!expiredOwn || expiredOwn.length === 0) return;

      const mediaPaths = expiredOwn
        .map((r) => r.storage_path)
        .filter((p): p is string => Boolean(p));

      if (mediaPaths.length > 0) {
        await supabase.storage.from('status-media').remove(mediaPaths);
      }

      const expiredIds = expiredOwn.map((r) => r.id);
      await supabase
        .from('statuses')
        .delete()
        .in('id', expiredIds)
        .eq('user_id', currentUser.id);
    } catch {
      // Non-blocking automatic cleanup
    }
  }, [currentUser.id]);

  const loadStatuses = useCallback(async () => {
    setLoading(true);
    try {
      // Run expired cleanup in background so opening Status tab is instant
      void purgeOwnExpiredStatuses();
      const nowIso = new Date().toISOString();
      const [{ data: statusRows, error }, { data: myViews }, { data: muteRows }] = await Promise.all([
        supabase
          .from('statuses')
          .select('*, profile:profiles!statuses_user_id_fkey(*)')
          .gt('expires_at', nowIso)
          .order('created_at', { ascending: false }),
        supabase.from('status_views').select('status_id').eq('viewer_id', currentUser.id),
        supabase.from('status_mutes').select('muted_user_id').eq('user_id', currentUser.id),
      ]);

      if (error) throw error;

      const viewedSet = new Set((myViews || []).map((v) => v.status_id));
      const mutedSet = new Set((muteRows || []).map((m) => m.muted_user_id));
      setMutedIds(mutedSet);

      const rows = ((statusRows || []) as StatusRecord[])
        .filter((r) => isStatusActive(r))
        .filter((r) => {
          const deptMatch = r.department_id
            ? !currentUser.department_id || r.department_id === currentUser.department_id
            : !currentUser.department || currentUser.department === 'Computer Science';
          const myLvl = currentUser.programme_level || 'ND 2';
          const rowLevel = r.programme_level || 'ND 2';
          const levelMatch =
            rowLevel === 'All' ||
            myLvl.includes('All') ||
            rowLevel === myLvl;
          return deptMatch && levelMatch;
        });
      const allIds = rows.map((r) => r.id);
      const ownIds = rows.filter((r) => r.user_id === currentUser.id).map((r) => r.id);
      const storagePaths = rows.map((r) => r.storage_path).filter((p): p is string => Boolean(p));

      const [urlMap, ownViewsRes, reactionsRes] = await Promise.all([
        storagePaths.length > 0
          ? batchSignStorageUrls('status-media', storagePaths, 3600)
          : Promise.resolve({} as Record<string, string>),
        ownIds.length > 0
          ? supabase.from('status_views').select('status_id').in('status_id', ownIds)
          : Promise.resolve({ data: [] as Array<{ status_id: string }> }),
        allIds.length > 0
          ? supabase.from('status_reactions').select('status_id, user_id, reaction').in('status_id', allIds)
          : Promise.resolve({ data: [] as Array<{ status_id: string; user_id: string; reaction: string }> }),
      ]);

      const viewCountMap = new Map<string, number>();
      for (const v of ownViewsRes.data || []) {
        viewCountMap.set(v.status_id, (viewCountMap.get(v.status_id) || 0) + 1);
      }

      const likeCountMap = new Map<string, number>();
      const likedByMeSet = new Set<string>();
      for (const rx of reactionsRes.data || []) {
        if (rx.reaction === '❤️') {
          likeCountMap.set(rx.status_id, (likeCountMap.get(rx.status_id) || 0) + 1);
          if (rx.user_id === currentUser.id) likedByMeSet.add(rx.status_id);
        }
      }

      const finalRows = rows.map((r) => ({
        ...r,
        viewed_by_me: viewedSet.has(r.id),
        views_count: viewCountMap.get(r.id) ?? 0,
        likes_count: likeCountMap.get(r.id) ?? 0,
        liked_by_me: likedByMeSet.has(r.id),
        signed_url: r.storage_path ? urlMap[r.storage_path] : undefined,
      }));
      setStatuses(finalRows);
      try {
        localStorage.setItem(`${STATUS_CACHE_PREFIX}${currentUser.id}`, JSON.stringify(finalRows));
      } catch {
        // Ignore storage quota issues
      }
      onStatusesChanged?.(Array.from(new Set(finalRows.map((r) => r.user_id))));
    } catch (err) {
      if (navigator.onLine) {
        const msg = extractSupabaseErrorMessage(err, 'Unable to load status updates.');
        setErrorMsg(
          /infinite recursion/i.test(msg)
            ? 'Status policy recursion detected — run supabase/migrations/004_lecturer_portal_and_fixes.sql in Supabase SQL Editor to resolve it immediately.'
            : msg
        );
      }
    } finally {
      setLoading(false);
    }
  }, [currentUser.department_id, currentUser.id, currentUser.programme_level, onStatusesChanged, purgeOwnExpiredStatuses]);

  useEffect(() => {
    void loadStatuses();
  }, [loadStatuses]);

  // Automatic 24-hour expiration ticker
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const hasNewlyExpiredOwn = statuses.some(
      (s) => s.user_id === currentUser.id && !isStatusActive(s, nowMs)
    );
    if (hasNewlyExpiredOwn) {
      void purgeOwnExpiredStatuses();
    }
    if (statuses.some((s) => !isStatusActive(s, nowMs))) {
      setStatuses((prev) => {
        const kept = prev.filter((s) => isStatusActive(s, nowMs));
        onStatusesChanged?.(Array.from(new Set(kept.map((r) => r.user_id))));
        return kept;
      });
    }
    if (activeViewer && !isStatusActive(activeViewer, nowMs)) {
      setActiveViewer(null);
    }
  }, [nowMs, statuses, activeViewer, currentUser.id, onStatusesChanged, purgeOwnExpiredStatuses]);

  const openCreateWithType = (type: 'text' | 'image' | 'video') => {
    setStatusType(type);
    setErrorMsg(null);
    setMediaFile(null);
    setCreateOpen(true);
  };

  const handleCreateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setUploadProgressText(statusType === 'text' ? 'Publishing status...' : 'Optimizing media...');
    setErrorMsg(null);
    try {
      let storagePath: string | null = null;
      let localPreviewUrl: string | undefined;

      if (statusType !== 'text') {
        if (!mediaFile) {
          setErrorMsg('Choose an image or video file.');
          setSubmitting(false);
          setUploadProgressText(null);
          return;
        }
        if (statusType === 'image' && mediaFile.size > MAX_STATUS_IMAGE_BYTES) {
          setErrorMsg('Image status must be 15 MB or smaller.');
          setSubmitting(false);
          setUploadProgressText(null);
          return;
        }
        if (statusType === 'video' && mediaFile.size > MAX_STATUS_VIDEO_BYTES) {
          setErrorMsg('Video status must be 25 MB or smaller for fast upload.');
          setSubmitting(false);
          setUploadProgressText(null);
          return;
        }

        const preparedFile =
          statusType === 'image' ? await compressStatusImageFast(mediaFile) : mediaFile;
        localPreviewUrl = URL.createObjectURL(preparedFile);
        previewUrlsRef.current.push(localPreviewUrl);

        setUploadProgressText(
          `Uploading ${statusType === 'video' ? 'video' : 'photo'} (${Math.max(1, Math.round(preparedFile.size / 1024))} KB)...`
        );

        const ext = (preparedFile.name.split('.').pop() || (statusType === 'video' ? 'mp4' : 'jpg')).toLowerCase();
        storagePath = `${currentUser.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
        const contentType =
          preparedFile.type || (statusType === 'video' ? 'video/mp4' : 'image/jpeg');

        const uploadPromise = supabase.storage
          .from('status-media')
          .upload(storagePath, preparedFile, {
            cacheControl: '3600',
            contentType,
          });
        const timeoutPromise = new Promise<{ error: Error }>((_, reject) =>
          setTimeout(() => reject(new Error('Upload timed out. Check your internet speed and try a smaller video.')), 45000)
        );
        const { error: upErr } = await Promise.race([uploadPromise, timeoutPromise]);
        if (upErr) throw upErr;
      } else if (!textContent.trim()) {
        setErrorMsg('Enter status text.');
        setSubmitting(false);
        setUploadProgressText(null);
        return;
      }

      setUploadProgressText('Finalizing status...');
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const baseInsertPayload: Record<string, unknown> = {
        user_id: currentUser.id,
        status_type: statusType,
        text_content: statusType === 'text' ? textContent.trim() : null,
        background_color: statusType === 'text' ? bgColor : null,
        storage_path: storagePath,
        caption: statusType !== 'text' ? caption.trim() || null : null,
        privacy,
        expires_at: expiresAt,
        ...(currentUser.department_id && currentUser.department_id !== 'default-cs'
          ? { department_id: currentUser.department_id }
          : {}),
        programme_level: currentUser.programme_level || 'ND 2',
      };

      let insRes = await supabase
        .from('statuses')
        .insert(baseInsertPayload)
        .select('*')
        .single();

      if (insRes.error && /department_id|programme_level/i.test(insRes.error.message)) {
        const { department_id: _d, programme_level: _l, ...legacyPayload } = baseInsertPayload;
        insRes = await supabase.from('statuses').insert(legacyPayload).select('*').single();
      }

      if (insRes.error || !insRes.data) throw insRes.error || new Error('Status creation failed.');
      const inserted = insRes.data;

      if (privacy === 'selected' && selectedAudience.length > 0) {
        const { error: audErr } = await supabase.from('status_allowed_viewers').insert(
          selectedAudience.map((viewerId) => ({
            status_id: inserted.id,
            viewer_id: viewerId,
          }))
        );
        if (audErr) {
          console.warn('Selected audience save warning:', audErr.message);
        }
      }

      // Optimistically insert into UI right away so publishing finishes instantaneously
      const optimisticRecord: StatusRecord = {
        ...(inserted as StatusRecord),
        profile: currentUser,
        views_count: 0,
        viewed_by_me: false,
        likes_count: 0,
        liked_by_me: false,
        signed_url: localPreviewUrl,
      };
      setStatuses((prev) => {
        const next = [optimisticRecord, ...prev];
        onStatusesChanged?.(Array.from(new Set(next.map((r) => r.user_id))));
        return next;
      });

      // Sign persistent URL in background
      if (storagePath) {
        void signSingleStorageUrl('status-media', storagePath, 3600).then((signed) => {
          if (!signed) return;
          setStatuses((prev) =>
            prev.map((s) => (s.id === inserted.id ? { ...s, signed_url: signed } : s))
          );
        });
      }

      setCreateOpen(false);
      setTextContent('');
      setCaption('');
      setMediaFile(null);
    } catch (err) {
      const msg = extractSupabaseErrorMessage(
        err,
        'Failed to post status. Ensure migration 004 is applied in Supabase SQL Editor.'
      );
      setErrorMsg(
        /infinite recursion/i.test(msg)
          ? 'Please run supabase/migrations/004_lecturer_portal_and_fixes.sql in Supabase SQL Editor to fix the status policy recursion.'
          : msg
      );
    } finally {
      setSubmitting(false);
      setUploadProgressText(null);
    }
  };

  const openStatusViewer = async (st: StatusRecord) => {
    setVideoMuted(false);
    setVideoPaused(false);
    setViewerNotice(null);
    setActiveViewer(st);
    if (st.user_id !== currentUser.id) {
      await supabase
        .from('status_views')
        .upsert({ status_id: st.id, viewer_id: currentUser.id }, { onConflict: 'status_id,viewer_id' });
      setStatuses((prev) => prev.map((x) => (x.id === st.id ? { ...x, viewed_by_me: true } : x)));
      setViewersList([]);
    } else {
      const { data } = await supabase
        .from('status_views')
        .select('viewer_id, viewed_at, profile:profiles!status_views_viewer_id_fkey(*)')
        .eq('status_id', st.id)
        .order('viewed_at', { ascending: false });
      const rows = (data || []) as unknown as Array<{
        viewer_id: string;
        viewed_at: string;
        profile?: Profile;
      }>;
      setViewersList(rows);
      setStatuses((prev) =>
        prev.map((x) => (x.id === st.id ? { ...x, views_count: rows.length } : x))
      );
    }
  };

  const handleToggleLikeStatus = async (st: StatusRecord) => {
    const currentlyLiked = Boolean(st.liked_by_me);
    const nextLikesCount = Math.max(0, (st.likes_count || 0) + (currentlyLiked ? -1 : 1));
    setActiveViewer((prev) =>
      prev && prev.id === st.id ? { ...prev, liked_by_me: !currentlyLiked, likes_count: nextLikesCount } : prev
    );
    setStatuses((prev) =>
      prev.map((item) =>
        item.id === st.id ? { ...item, liked_by_me: !currentlyLiked, likes_count: nextLikesCount } : item
      )
    );

    if (currentlyLiked) {
      await supabase
        .from('status_reactions')
        .delete()
        .eq('status_id', st.id)
        .eq('user_id', currentUser.id);
    } else {
      await supabase
        .from('status_reactions')
        .upsert(
          { status_id: st.id, user_id: currentUser.id, reaction: '❤️' },
          { onConflict: 'status_id,user_id' }
        );
    }
  };

  const handleShareStatus = async (st: StatusRecord) => {
    const shareTitle = `${st.profile?.full_name || 'Student'} on ZACAST STUDENT CONNECT`;
    const shareText =
      st.status_type === 'text'
        ? st.text_content || ''
        : st.caption || `Check out this ${st.status_type} status on ZACAST STUDENT CONNECT!`;
    const shareUrl = st.signed_url || window.location.origin;

    if (navigator.share) {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to clipboard copy
      }
    }
    try {
      await navigator.clipboard?.writeText(`${shareText}\n${shareUrl}`.trim());
      setViewerNotice('Status link & text copied to share!');
      setTimeout(() => setViewerNotice(null), 2400);
    } catch {
      setViewerNotice('Could not copy status link.');
    }
  };

  const handleReactStatus = async (st: StatusRecord, emoji: string) => {
    if (emoji === '❤️') {
      await handleToggleLikeStatus(st);
      return;
    }
    await supabase
      .from('status_reactions')
      .upsert(
        { status_id: st.id, user_id: currentUser.id, reaction: emoji },
        { onConflict: 'status_id,user_id' }
      );
    setViewerNotice(`Sent ${emoji}`);
    setTimeout(() => setViewerNotice(null), 1800);
  };

  const handleMuteUser = async (userId: string) => {
    await supabase.from('status_mutes').upsert({ user_id: currentUser.id, muted_user_id: userId });
    setActiveViewer(null);
    setMutedIds((prev) => new Set(prev).add(userId));
  };

  const handleDeleteOwnStatus = async (st: StatusRecord) => {
    setMyStatusActionTarget(null);
    if (activeViewer?.id === st.id) setActiveViewer(null);
    setStatuses((prev) => prev.filter((item) => item.id !== st.id));

    if (st.storage_path) {
      await supabase.storage.from('status-media').remove([st.storage_path]);
    }
    await supabase.from('statuses').delete().eq('id', st.id).eq('user_id', currentUser.id);
  };

  const activeStatuses = useMemo(
    () => statuses.filter((s) => isStatusActive(s, nowMs)),
    [statuses, nowMs]
  );

  const myStatuses = useMemo(
    () => activeStatuses.filter((s) => s.user_id === currentUser.id),
    [activeStatuses, currentUser.id]
  );
  const recentOthers = useMemo(
    () =>
      activeStatuses.filter(
        (s) => s.user_id !== currentUser.id && !mutedIds.has(s.user_id) && !s.viewed_by_me
      ),
    [activeStatuses, currentUser.id, mutedIds]
  );
  const viewedOthers = useMemo(
    () =>
      activeStatuses.filter(
        (s) => s.user_id !== currentUser.id && !mutedIds.has(s.user_id) && s.viewed_by_me
      ),
    [activeStatuses, currentUser.id, mutedIds]
  );

  return (
    <div className="relative h-full w-full max-w-full overflow-hidden flex flex-col bg-[#F4F6F8] dark:bg-[#0B141A]">
      {showMyStatusView ? (
        /* WhatsApp-style "My status" management screen */
        <div className="relative flex flex-col h-full w-full max-w-full overflow-hidden">
          <div className="h-14 px-2.5 sm:px-4 bg-[#0B2348] dark:bg-[#202C33] text-white flex items-center justify-between gap-2 shrink-0 border-b border-white/10 dark:border-[#2A3942]">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setShowMyStatusView(false)}
                aria-label="Back to status updates"
                className="p-2 -ml-1 rounded-full hover:bg-white/10 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h2 className="text-base font-bold truncate">My status</h2>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openCreateWithType('text')}
              className="min-h-[36px] px-3 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add
            </button>
          </div>

          <div className="flex-1 overflow-y-auto scroll-smooth-touch pb-28">
            <div className="max-w-3xl mx-auto">
              {myStatuses.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <p className="text-sm font-bold text-[#0B2348] dark:text-white">
                    No active status updates
                  </p>
                  <p className="text-xs text-slate-500">
                    Share a text note, photo, or video. Updates disappear automatically after 24 hours.
                  </p>
                  <button
                    type="button"
                    onClick={() => openCreateWithType('text')}
                    className="min-h-[42px] px-5 rounded-xl bg-[#087A45] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> Create Status
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800 bg-white dark:bg-slate-900 sm:mt-4 sm:rounded-2xl sm:border sm:border-slate-200 dark:sm:border-slate-800 overflow-hidden">
                  {myStatuses.map((st) => {
                    const count = st.views_count ?? 0;
                    return (
                      <div
                        key={st.id}
                        className="px-4 py-3 flex items-center gap-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => void openStatusViewer(st)}
                          className="flex items-center gap-3.5 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          {/* Circular 48px status thumbnail */}
                          {st.status_type === 'text' ? (
                            <div
                              style={{ backgroundColor: st.background_color || '#0B2348' }}
                              className="w-12 h-12 rounded-full flex items-center justify-center p-1.5 text-center text-[7px] leading-tight font-medium text-white shrink-0 overflow-hidden shadow-2xs"
                            >
                              <span className="line-clamp-3 break-words">{st.text_content}</span>
                            </div>
                          ) : st.status_type === 'image' && st.signed_url ? (
                            <img
                              src={st.signed_url}
                              alt={st.caption || 'Status'}
                              className="w-12 h-12 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center text-white shrink-0">
                              {st.status_type === 'video' ? (
                                <Video className="w-5 h-5" />
                              ) : (
                                <ImageIcon className="w-5 h-5" />
                              )}
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-1.5">
                              <span className="tabular-nums">
                                {count} {count === 1 ? 'view' : 'views'}
                              </span>
                              {count > 0 && (
                                <Heart className="w-3.5 h-3.5 text-[#087A45] fill-[#087A45] inline shrink-0" />
                              )}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {formatTimeShort(st.created_at)} · {getPrivacyLabel(st.privacy)} ·{' '}
                              {formatStatusExpiryRemaining(st.expires_at, nowMs)}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setMyStatusActionTarget(st)}
                          aria-label="Status actions"
                          className="p-2 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="px-4 py-4 text-center text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#087A45] shrink-0" />
                <span>Your status updates disappear automatically after 24 hours.</span>
              </p>
            </div>
          </div>

          {/* Dual WhatsApp-style FABs: Text Pencil + Photo/Video Camera */}
          <div className="absolute bottom-5 right-4 z-10 flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => openCreateWithType('text')}
              aria-label="Create text status"
              title="Write text status"
              className="w-11 h-11 rounded-2xl bg-white dark:bg-slate-800 text-[#0B2348] dark:text-white border border-slate-200 dark:border-slate-700 shadow-md flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => openCreateWithType('image')}
              aria-label="Create photo or video status"
              title="Upload photo or video status"
              className="w-14 h-14 rounded-2xl bg-[#087A45] hover:bg-[#066337] text-white shadow-lg flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
            >
              <Camera className="w-6 h-6" />
            </button>
          </div>
        </div>
      ) : (
        /* Main Status Updates View */
        <div className="h-full overflow-y-auto scroll-smooth-touch p-4 sm:p-6">
          <div className="max-w-3xl mx-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-[#0B2348] dark:text-white">Status Updates</h2>
                <p className="text-xs text-slate-500">Updates are deleted automatically after 24 hours</p>
              </div>
              <button
                type="button"
                onClick={() => openCreateWithType('text')}
                className="min-h-[42px] px-4 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Add Status
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] px-4 py-2.5 text-xs flex items-center justify-between gap-2">
                <span className="break-words min-w-0">{errorMsg}</span>
                <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* My Status Card */}
            <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  myStatuses.length > 0 ? setShowMyStatusView(true) : openCreateWithType('text')
                }
                className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
              >
                <Avatar
                  src={currentUser.avatar_url}
                  name={currentUser.full_name}
                  size="md"
                  hasActiveStatus={myStatuses.length > 0}
                />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0B2348] dark:text-white">My status</p>
                  <p className="text-xs text-slate-500 truncate">
                    {myStatuses.length > 0
                      ? `${myStatuses.length} active · Tap to view & manage`
                      : 'Tap to add a text, photo, or video status'}
                  </p>
                </div>
              </button>

              {myStatuses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMyStatusView(true)}
                  aria-label="Manage my statuses"
                  className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 shrink-0 cursor-pointer"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Recent Updates */}
            <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">Recent Updates</h3>
              </div>
              {loading ? (
                <div className="p-6 text-center text-xs text-slate-500">Loading status updates...</div>
              ) : recentOthers.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No unseen updates right now.</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recentOthers.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => void openStatusViewer(st)}
                      className="w-full px-4 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left cursor-pointer"
                    >
                      <Avatar
                        src={st.profile?.avatar_url}
                        name={st.profile?.full_name || 'Student'}
                        size="md"
                        hasActiveStatus
                        statusViewed={false}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">
                          {st.profile?.full_name || 'Student'}
                        </p>
                        <p className="text-xs text-slate-500">
                          {formatTimeShort(st.created_at)} · {formatStatusExpiryRemaining(st.expires_at, nowMs)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Viewed Updates */}
            {viewedOthers.length > 0 && (
              <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
                  <h3 className="text-xs font-bold text-slate-500">Viewed Updates</h3>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {viewedOthers.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => void openStatusViewer(st)}
                      className="w-full px-4 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left cursor-pointer"
                    >
                      <div className="p-0.5 rounded-full border-2 border-slate-300 dark:border-slate-600 shrink-0">
                        <Avatar src={st.profile?.avatar_url} name={st.profile?.full_name || 'Student'} size="md" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 truncate">
                          {st.profile?.full_name || 'Student'}
                        </p>
                        <p className="text-xs text-slate-500">{formatTimeShort(st.created_at)}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Viewport-Safe "My status" Action Sheet */}
      <AnimatePresence>
        {myStatusActionTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMyStatusActionTarget(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden py-1.5"
            >
              <button
                type="button"
                onClick={() => {
                  const target = myStatusActionTarget;
                  setMyStatusActionTarget(null);
                  void openStatusViewer(target);
                }}
                className="w-full px-4 py-3 text-left text-sm font-medium text-[#0B2348] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
              >
                <Eye className="w-4 h-4 text-[#087A45]" /> View status &amp; viewers
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteOwnStatus(myStatusActionTarget)}
                className="w-full px-4 py-3 text-left text-sm font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-3 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" /> Delete status
              </button>
              <button
                type="button"
                onClick={() => setMyStatusActionTarget(null)}
                className="w-full px-4 py-2.5 text-center text-xs font-semibold text-slate-500 border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create Status Modal */}
      <AnimatePresence>
        {createOpen && (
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
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handleCreateStatus}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto scroll-smooth-touch"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white">Post Status Update</h3>
                <button type="button" onClick={() => setCreateOpen(false)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
                {(['text', 'image', 'video'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setStatusType(t)}
                    className={`py-2 rounded-lg capitalize cursor-pointer ${
                      statusType === t
                        ? 'bg-white dark:bg-slate-900 text-[#0B2348] dark:text-white shadow-2xs'
                        : 'text-slate-500'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {statusType === 'text' ? (
                <>
                  <textarea
                    rows={4}
                    value={textContent}
                    onChange={(e) => setTextContent(e.target.value)}
                    placeholder="Share an update with your classmates..."
                    style={{ backgroundColor: bgColor }}
                    className="w-full rounded-2xl p-4 text-white placeholder-white/70 text-base font-medium focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-500">Background:</span>
                    {BG_SWATCHES.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setBgColor(color)}
                        style={{ backgroundColor: color }}
                        className={`w-6 h-6 rounded-full cursor-pointer ${
                          bgColor === color ? 'ring-2 ring-offset-2 ring-[#087A45]' : ''
                        }`}
                      />
                    ))}
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <label className="w-full min-w-0 overflow-hidden flex flex-col items-center justify-center border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-6 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 text-center">
                    <ImageIcon className="w-8 h-8 text-[#087A45] mb-2 shrink-0" />
                    <span className="w-full max-w-full text-xs font-medium text-slate-600 dark:text-slate-300 break-all [overflow-wrap:anywhere] line-clamp-3 px-1">
                      {mediaFile ? mediaFile.name : `Choose ${statusType} file`}
                    </span>
                    <input
                      type="file"
                      accept={statusType === 'image' ? 'image/*' : 'video/mp4,video/webm,video/quicktime,video/*'}
                      className="hidden"
                      onChange={(e) => setMediaFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  {errorMsg && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400 break-words">
                      {errorMsg}
                    </p>
                  )}
                  <input
                    type="text"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="Add a caption (optional)"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  />
                </div>
              )}

              {statusType === 'text' && errorMsg && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400 break-words">
                  {errorMsg}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">Privacy Audience</label>
                <select
                  value={privacy}
                  onChange={(e) => setPrivacy(e.target.value as StatusPrivacy)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                >
                  <option value="everyone">Everyone in Department</option>
                  <option value="contacts">My Chat Contacts Only</option>
                  <option value="selected">Selected Classmates Only</option>
                </select>
              </div>

              {privacy === 'selected' && (
                <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl p-2 space-y-1">
                  {allProfiles
                    .filter((p) => p.id !== currentUser.id)
                    .map((p) => (
                      <label key={p.id} className="flex items-center gap-2 text-xs py-1 px-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedAudience.includes(p.id)}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedAudience((prev) => [...prev, p.id]);
                            else setSelectedAudience((prev) => prev.filter((id) => id !== p.id));
                          }}
                        />
                        <span>{p.full_name}</span>
                      </label>
                    ))}
                </div>
              )}

              {submitting && uploadProgressText && (
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-[#00843D]/30 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-[#007A33] dark:text-emerald-300">
                    <span>{uploadProgressText}</span>
                    <span className="animate-pulse">Fast Upload</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-emerald-200 dark:bg-emerald-900 overflow-hidden">
                    <div className="h-full w-2/3 bg-[#00843D] rounded-full animate-pulse" />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Send className="w-4 h-4" /> {submitting ? 'Publishing...' : 'Publish Status'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* True WhatsApp-Style Edge-to-Edge Fullscreen Status Viewer */}
      <AnimatePresence>
        {activeViewer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-black text-white overflow-hidden select-none"
          >
            {/* Fullscreen Media / Text Layer */}
            <div
              className="absolute inset-0 flex items-center justify-center bg-black"
              onClick={() => {
                if (activeViewer.status_type === 'video' && viewerVideoRef.current) {
                  if (viewerVideoRef.current.paused) {
                    void viewerVideoRef.current.play();
                    setVideoPaused(false);
                  } else {
                    viewerVideoRef.current.pause();
                    setVideoPaused(true);
                  }
                }
              }}
            >
              {activeViewer.status_type === 'text' ? (
                <div
                  style={{ backgroundColor: activeViewer.background_color || '#00843D' }}
                  className="w-full h-full flex items-center justify-center p-8 text-center text-2xl sm:text-3xl font-extrabold leading-relaxed tracking-tight"
                >
                  <p className="max-w-xl break-words drop-shadow-sm">{activeViewer.text_content}</p>
                </div>
              ) : activeViewer.status_type === 'image' && activeViewer.signed_url ? (
                <img
                  src={activeViewer.signed_url}
                  alt={activeViewer.caption || 'Status'}
                  className="w-full h-full object-contain"
                />
              ) : activeViewer.status_type === 'video' && activeViewer.signed_url ? (
                <>
                  <video
                    key={activeViewer.id}
                    ref={(el) => {
                      viewerVideoRef.current = el;
                      if (el) {
                        el.play().catch(() => {
                          // If mobile browser blocks unmuted autoplay, automatically play muted
                          el.muted = true;
                          setVideoMuted(true);
                          void el.play().catch(() => {});
                        });
                      }
                    }}
                    src={activeViewer.signed_url}
                    autoPlay
                    playsInline
                    loop
                    muted={videoMuted}
                    className="w-full h-full object-contain"
                  />
                  {videoPaused && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20">
                      <div className="w-16 h-16 rounded-full bg-black/60 backdrop-blur-xs flex items-center justify-center">
                        <Play className="w-8 h-8 text-white fill-white ml-1" />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-white/70">Media unavailable</p>
              )}
            </div>

            {/* Top WhatsApp-style Progress + Header Overlay */}
            <div className="absolute top-0 inset-x-0 z-20 pt-safe bg-gradient-to-b from-black/85 via-black/45 to-transparent">
              <div className="px-3 pt-2">
                <div className="w-full h-1 rounded-full bg-white/30 overflow-hidden">
                  <div className="h-full w-full bg-white rounded-full" />
                </div>
              </div>
              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveViewer(null)}
                    aria-label="Back"
                    className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <Avatar
                    src={activeViewer.profile?.avatar_url}
                    name={activeViewer.profile?.full_name || 'Student'}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate drop-shadow-xs">
                      {activeViewer.profile?.full_name || 'Student'}
                    </p>
                    <p className="text-[11px] text-white/80 truncate">
                      {formatTimeShort(activeViewer.created_at)} ·{' '}
                      {formatStatusExpiryRemaining(activeViewer.expires_at, nowMs)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {activeViewer.status_type === 'video' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (!viewerVideoRef.current) return;
                          if (viewerVideoRef.current.paused) {
                            void viewerVideoRef.current.play();
                            setVideoPaused(false);
                          } else {
                            viewerVideoRef.current.pause();
                            setVideoPaused(true);
                          }
                        }}
                        aria-label={videoPaused ? 'Play video' : 'Pause video'}
                        className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                      >
                        {videoPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setVideoMuted((m) => !m)}
                        aria-label={videoMuted ? 'Unmute video' : 'Mute video'}
                        className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                      >
                        {videoMuted ? <VolumeX className="w-4 h-4 text-amber-300" /> : <Volume2 className="w-4 h-4" />}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleShareStatus(activeViewer)}
                    aria-label="Share status"
                    className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                  {activeViewer.user_id !== currentUser.id ? (
                    <button
                      type="button"
                      onClick={() => void handleMuteUser(activeViewer.user_id)}
                      className="px-2.5 py-1.5 rounded-full hover:bg-white/15 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <VolumeX className="w-4 h-4" /> Mute
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleDeleteOwnStatus(activeViewer)}
                      className="p-2 rounded-full hover:bg-white/15 text-red-400 cursor-pointer"
                      aria-label="Delete status"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Caption, Like, Share & Reactions Overlay */}
            <div className="absolute bottom-0 inset-x-0 z-20 px-4 pb-6 pt-10 pb-safe bg-gradient-to-t from-black/90 via-black/55 to-transparent text-center space-y-3">
              {viewerNotice && (
                <div className="inline-block px-3.5 py-1 rounded-full bg-[#00843D] text-white text-xs font-bold shadow-md">
                  {viewerNotice}
                </div>
              )}

              {activeViewer.caption && (
                <p className="text-sm sm:text-base font-medium text-white drop-shadow-sm max-w-xl mx-auto">
                  {activeViewer.caption}
                </p>
              )}

              {/* Primary Like & Share Action Row (Always available like WhatsApp) */}
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleToggleLikeStatus(activeViewer)}
                  className={`min-h-[42px] px-4 rounded-full font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 ${
                    activeViewer.liked_by_me
                      ? 'bg-red-500 text-white shadow-lg'
                      : 'bg-white/15 hover:bg-white/25 text-white backdrop-blur-xs'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${activeViewer.liked_by_me ? 'fill-white' : ''}`} />
                  <span>{activeViewer.liked_by_me ? 'Liked' : 'Like'}</span>
                  {(activeViewer.likes_count || 0) > 0 && (
                    <span className="ml-0.5 tabular-nums">({activeViewer.likes_count})</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleShareStatus(activeViewer)}
                  className="min-h-[42px] px-4 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-1.5 backdrop-blur-xs cursor-pointer active:scale-95"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share</span>
                </button>
              </div>

              {activeViewer.user_id === currentUser.id ? (
                <div className="max-w-md mx-auto bg-white/12 backdrop-blur-xs rounded-2xl p-3 text-left text-xs">
                  <p className="font-semibold flex items-center justify-between gap-2 mb-2">
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5" /> Viewed by {viewersList.length}
                    </span>
                    <span className="inline-flex items-center gap-1 text-red-300">
                      <Heart className="w-3.5 h-3.5 fill-red-400 text-red-400" /> {activeViewer.likes_count || 0} likes
                    </span>
                  </p>
                  {viewersList.length > 0 && (
                    <div className="max-h-24 overflow-y-auto space-y-1">
                      {viewersList.map((v) => (
                        <div key={v.viewer_id} className="flex justify-between text-white/85">
                          <span>{v.profile?.full_name || 'Member'}</span>
                          <span>{formatTimeShort(v.viewed_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap justify-center gap-2">
                  {QUICK_REACTION_EMOJIS.filter((e) => e !== '❤️').map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => void handleReactStatus(activeViewer, em)}
                      className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-lg cursor-pointer active:scale-110 transition-transform"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
