import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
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
  Type,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  formatTimeShort,
  isEntityVisibleToUser,
  normalizeStrictProgrammeLevel,
  supabase,
} from '../lib/supabase';
import { extractSupabaseErrorMessage } from '../lib/validation';
import {
  batchSignStorageUrls,
  compressStatusImageFast,
  signSingleStorageUrl,
} from '../lib/mediaSpeed';
import { QUICK_REACTION_EMOJIS } from '../lib/emojiCatalog';
import { toggleStarMessage } from '../lib/plusFeatures';
import { encodeStatusReplyPayload } from '../lib/richMessageCodec';
import type { AppRole, Profile, StatusPrivacy, StatusRecord } from '../types/database';
import { Avatar } from './Avatar';

interface StatusPanelProps {
  currentUser: Profile;
  globalRole?: AppRole;
  allProfiles: Profile[];
  onStatusesChanged?: (activeUserIds: string[]) => void;
  onReplySent?: () => void;
}

export type StatusFontId = 'modern' | 'classic' | 'bold' | 'typewriter';

export interface StatusFontPreset {
  id: StatusFontId;
  label: string;
  className: string;
}

export const STATUS_FONT_PRESETS: StatusFontPreset[] = [
  { id: 'modern', label: 'Modern', className: 'font-sans font-bold tracking-tight' },
  { id: 'classic', label: 'Classic', className: 'font-serif font-semibold tracking-normal' },
  { id: 'bold', label: 'Bold', className: 'font-display font-black tracking-tight uppercase' },
  { id: 'typewriter', label: 'Mono', className: 'font-mono font-semibold tracking-wide' },
];

export const BG_SWATCHES: Array<{ id: string; value: string; label: string }> = [
  { id: 'emerald', value: '#00843D', label: 'ZACAST Green' },
  { id: 'forest', value: 'linear-gradient(135deg, #00843D 0%, #0B2348 100%)', label: 'Emerald Navy' },
  { id: 'teal', value: 'linear-gradient(135deg, #0F766E 0%, #10B981 100%)', label: 'Teal Mint' },
  { id: 'navy', value: '#0B2348', label: 'Midnight Navy' },
  { id: 'sunset', value: 'linear-gradient(135deg, #9A3412 0%, #DC2626 100%)', label: 'Sunset Crimson' },
  { id: 'royal', value: 'linear-gradient(135deg, #4C1D95 0%, #2563EB 100%)', label: 'Royal Violet' },
  { id: 'gold', value: 'linear-gradient(135deg, #92400E 0%, #D97706 100%)', label: 'Warm Amber' },
];

const MAX_STATUS_TEXT_LENGTH = 350;
const MAX_STATUS_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_STATUS_IMAGE_BYTES = 15 * 1024 * 1024;
const STORY_DURATION_MS = 5500;
const STATUS_CACHE_PREFIX = 'zacast_cache_statuses_v2_';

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

export function encodeStatusTextStyle(background: string, fontId: StatusFontId): string {
  if (fontId === 'modern' && !background.includes('|')) {
    return background;
  }
  return `${background}|font:${fontId}`;
}

export function parseStatusTextStyle(raw?: string | null): {
  background: string;
  fontId: StatusFontId;
  fontClass: string;
} {
  const fallbackBg = '#00843D';
  if (!raw) {
    return {
      background: fallbackBg,
      fontId: 'modern',
      fontClass: STATUS_FONT_PRESETS[0].className,
    };
  }
  const markerIdx = raw.lastIndexOf('|font:');
  if (markerIdx === -1) {
    return {
      background: raw || fallbackBg,
      fontId: 'modern',
      fontClass: STATUS_FONT_PRESETS[0].className,
    };
  }
  const background = raw.slice(0, markerIdx).trim() || fallbackBg;
  const fontRaw = raw.slice(markerIdx + 6).trim() as StatusFontId;
  const matched = STATUS_FONT_PRESETS.find((f) => f.id === fontRaw) || STATUS_FONT_PRESETS[0];
  return {
    background,
    fontId: matched.id,
    fontClass: matched.className,
  };
}

export interface StatusUserGroup {
  userId: string;
  profile?: Profile;
  items: StatusRecord[];
  unviewedCount: number;
  latestCreatedAt: string;
}

export function groupStatusesByAuthor(items: StatusRecord[]): StatusUserGroup[] {
  const map = new Map<string, StatusUserGroup>();
  // Sort ascending inside each user's story reel so older stories play before newer ones
  const sortedAsc = [...items].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );
  for (const st of sortedAsc) {
    let group = map.get(st.user_id);
    if (!group) {
      group = {
        userId: st.user_id,
        profile: st.profile,
        items: [],
        unviewedCount: 0,
        latestCreatedAt: st.created_at,
      };
      map.set(st.user_id, group);
    }
    if (!group.profile && st.profile) group.profile = st.profile;
    group.items.push(st);
    if (!st.viewed_by_me) group.unviewedCount += 1;
    if (new Date(st.created_at).getTime() > new Date(group.latestCreatedAt).getTime()) {
      group.latestCreatedAt = st.created_at;
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.latestCreatedAt).getTime() - new Date(a.latestCreatedAt).getTime()
  );
}

function getPrivacyLabel(privacy: StatusPrivacy): string {
  if (privacy === 'contacts') return 'My contacts';
  if (privacy === 'selected') return 'Selected';
  return 'Department';
}

export const StatusPanel: React.FC<StatusPanelProps> = ({
  currentUser,
  globalRole = 'user',
  allProfiles,
  onStatusesChanged,
  onReplySent,
}) => {
  const myStrictLevel = normalizeStrictProgrammeLevel(currentUser.programme_level);
  const statusCacheKey = `${STATUS_CACHE_PREFIX}${currentUser.id}_${currentUser.department_id || 'cs'}_${myStrictLevel}`;

  const [statuses, setStatuses] = useState<StatusRecord[]>(() => {
    try {
      const raw = localStorage.getItem(statusCacheKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as StatusRecord[];
      return parsed.filter((s) => isStatusActive(s));
    } catch {
      return [];
    }
  });
  const [mutedIds, setMutedIds] = useState<Set<string>>(new Set());
  const [mutedExpanded, setMutedExpanded] = useState(false);
  const [loading, setLoading] = useState(statuses.length === 0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // WhatsApp-style "My status" management screen
  const [showMyStatusView, setShowMyStatusView] = useState(false);
  const [myStatusActionTarget, setMyStatusActionTarget] = useState<StatusRecord | null>(null);

  // Create status modal
  const [createOpen, setCreateOpen] = useState(false);
  const [statusType, setStatusType] = useState<'text' | 'image' | 'video'>('text');
  const [textContent, setTextContent] = useState('');
  const [bgStyle, setBgStyle] = useState(BG_SWATCHES[0].value);
  const [fontId, setFontId] = useState<StatusFontId>('modern');
  const [caption, setCaption] = useState('');
  const [privacy, setPrivacy] = useState<StatusPrivacy>('everyone');
  const [selectedAudience, setSelectedAudience] = useState<string[]>([]);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Fullscreen Story Carousel Viewer
  const [viewerReelIds, setViewerReelIds] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [storyProgress, setStoryProgress] = useState(0); // 0..100
  const [storyPaused, setStoryPaused] = useState(false);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoPaused, setVideoPaused] = useState(false);
  const [viewerNotice, setViewerNotice] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replyFocused, setReplyFocused] = useState(false);
  const [viewersList, setViewersList] = useState<
    Array<{ viewer_id: string; viewed_at: string; profile?: Profile }>
  >([]);

  const previewUrlsRef = useRef<string[]>([]);
  const viewerVideoRef = useRef<HTMLVideoElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const replyInputRef = useRef<HTMLInputElement | null>(null);

  const showTimedViewerNotice = useCallback((msg: string, ms = 2200) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setViewerNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setViewerNotice(null);
    }, ms);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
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
        .filter((r) =>
          isEntityVisibleToUser(currentUser, globalRole, r, { allowNullDeptBroadcast: false })
        );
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

      const reactionCountsMap = new Map<string, Record<string, number>>();
      const myReactionMap = new Map<string, string>();
      for (const rx of reactionsRes.data || []) {
        const counts = reactionCountsMap.get(rx.status_id) || {};
        counts[rx.reaction] = (counts[rx.reaction] || 0) + 1;
        reactionCountsMap.set(rx.status_id, counts);
        if (rx.user_id === currentUser.id) {
          myReactionMap.set(rx.status_id, rx.reaction);
        }
      }

      const finalRows: StatusRecord[] = rows.map((r) => {
        const counts = reactionCountsMap.get(r.id) || {};
        const myRx = myReactionMap.get(r.id) || null;
        return {
          ...r,
          viewed_by_me: viewedSet.has(r.id),
          views_count: viewCountMap.get(r.id) ?? 0,
          likes_count: counts['❤️'] ?? 0,
          liked_by_me: myRx === '❤️',
          my_reaction: myRx,
          reaction_counts: counts,
          signed_url: r.storage_path ? urlMap[r.storage_path] : undefined,
        };
      });

      setStatuses(finalRows);
      try {
        localStorage.setItem(statusCacheKey, JSON.stringify(finalRows));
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
  }, [currentUser, globalRole, onStatusesChanged, purgeOwnExpiredStatuses, statusCacheKey]);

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

  const activeStatuses = useMemo(
    () => statuses.filter((s) => isStatusActive(s, nowMs)),
    [statuses, nowMs]
  );

  // Active status currently displayed in the carousel
  const viewerReel = useMemo(() => {
    if (viewerReelIds.length === 0) return [];
    const byId = new Map(activeStatuses.map((s) => [s.id, s]));
    return viewerReelIds.map((id) => byId.get(id)).filter((s): s is StatusRecord => Boolean(s));
  }, [activeStatuses, viewerReelIds]);

  const activeViewer = viewerReel[viewerIndex] || null;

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
    if (viewerReelIds.length > 0 && viewerReel.length === 0) {
      setViewerReelIds([]);
      setViewerIndex(0);
    } else if (viewerIndex >= viewerReel.length && viewerReel.length > 0) {
      setViewerIndex(viewerReel.length - 1);
    }
  }, [
    nowMs,
    statuses,
    viewerReelIds.length,
    viewerReel.length,
    viewerIndex,
    currentUser.id,
    onStatusesChanged,
    purgeOwnExpiredStatuses,
  ]);

  const closeViewer = useCallback(() => {
    setViewerReelIds([]);
    setViewerIndex(0);
    setStoryProgress(0);
    setStoryPaused(false);
    setReplyText('');
    setReplyFocused(false);
    setViewerNotice(null);
  }, []);

  const recordViewAndLoadViewers = useCallback(
    async (st: StatusRecord) => {
      if (st.user_id !== currentUser.id) {
        if (!st.viewed_by_me) {
          setStatuses((prev) =>
            prev.map((x) => (x.id === st.id ? { ...x, viewed_by_me: true } : x))
          );
          await supabase
            .from('status_views')
            .upsert({ status_id: st.id, viewer_id: currentUser.id }, { onConflict: 'status_id,viewer_id' });
        }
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
    },
    [currentUser.id]
  );

  // Sync view & viewers whenever the active story item changes
  useEffect(() => {
    if (!activeViewer) return;
    setVideoMuted(false);
    setVideoPaused(false);
    setStoryProgress(0);
    setReplyText('');
    void recordViewAndLoadViewers(activeViewer);
  }, [activeViewer?.id, recordViewAndLoadViewers]);

  const goToNextStory = useCallback(() => {
    if (viewerIndex + 1 < viewerReel.length) {
      setViewerIndex((i) => i + 1);
      setStoryProgress(0);
      return;
    }
    closeViewer();
  }, [closeViewer, viewerIndex, viewerReel.length]);

  const goToPrevStory = useCallback(() => {
    if (viewerIndex > 0) {
      setViewerIndex((i) => i - 1);
      setStoryProgress(0);
    } else {
      setStoryProgress(0);
    }
  }, [viewerIndex]);

  // Timed auto-advance for text & image stories (pauses when held, paused, typing a reply, or video playing)
  useEffect(() => {
    if (!activeViewer) return;
    if (storyPaused || replyFocused || videoPaused) return;
    if (activeViewer.status_type === 'video') return;

    const tickMs = 80;
    const step = (tickMs / STORY_DURATION_MS) * 100;
    const id = window.setInterval(() => {
      setStoryProgress((prev) => {
        if (prev + step >= 100) {
          goToNextStory();
          return 0;
        }
        return prev + step;
      });
    }, tickMs);
    return () => window.clearInterval(id);
  }, [activeViewer, goToNextStory, replyFocused, storyPaused, videoPaused]);

  // Keyboard navigation inside fullscreen viewer
  useEffect(() => {
    if (!activeViewer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (replyFocused) {
        if (e.key === 'Escape') {
          replyInputRef.current?.blur();
        }
        return;
      }
      if (e.key === 'Escape') closeViewer();
      else if (e.key === 'ArrowRight') goToNextStory();
      else if (e.key === 'ArrowLeft') goToPrevStory();
      else if (e.key === ' ') {
        e.preventDefault();
        setStoryPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeViewer, closeViewer, goToNextStory, goToPrevStory, replyFocused]);

  const openReelAt = (reel: StatusRecord[], startIndex = 0) => {
    if (reel.length === 0) return;
    const safeIdx = Math.max(0, Math.min(startIndex, reel.length - 1));
    setViewerReelIds(reel.map((s) => s.id));
    setViewerIndex(safeIdx);
    setStoryProgress(0);
    setStoryPaused(false);
    setViewerNotice(null);
  };

  const openUserGroupViewer = (group: StatusUserGroup) => {
    const firstUnviewedIdx = group.items.findIndex((s) => !s.viewed_by_me);
    openReelAt(group.items, firstUnviewedIdx >= 0 ? firstUnviewedIdx : 0);
  };

  const openStatusViewer = (st: StatusRecord) => {
    if (st.user_id === currentUser.id) {
      const ownOrdered = [...myStatuses].sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
      const idx = ownOrdered.findIndex((s) => s.id === st.id);
      openReelAt(ownOrdered.length > 0 ? ownOrdered : [st], Math.max(0, idx));
      return;
    }
    const peerStatuses = activeStatuses
      .filter((s) => s.user_id === st.user_id)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const idx = peerStatuses.findIndex((s) => s.id === st.id);
    openReelAt(peerStatuses.length > 0 ? peerStatuses : [st], Math.max(0, idx));
  };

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
      const encodedTextStyle =
        statusType === 'text' ? encodeStatusTextStyle(bgStyle, fontId) : null;

      const baseInsertPayload: Record<string, unknown> = {
        user_id: currentUser.id,
        status_type: statusType,
        text_content: statusType === 'text' ? textContent.trim() : null,
        background_color: encodedTextStyle,
        storage_path: storagePath,
        caption: statusType !== 'text' ? caption.trim() || null : null,
        privacy,
        expires_at: expiresAt,
        ...(currentUser.department_id && currentUser.department_id !== 'default-cs'
          ? { department_id: currentUser.department_id }
          : {}),
        programme_level: myStrictLevel,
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

      const optimisticRecord: StatusRecord = {
        ...(inserted as StatusRecord),
        profile: currentUser,
        views_count: 0,
        viewed_by_me: false,
        likes_count: 0,
        liked_by_me: false,
        my_reaction: null,
        reaction_counts: {},
        signed_url: localPreviewUrl,
      };
      setStatuses((prev) => {
        const next = [optimisticRecord, ...prev];
        onStatusesChanged?.(Array.from(new Set(next.map((r) => r.user_id))));
        return next;
      });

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

  const applyLocalReaction = useCallback(
    (statusId: string, emoji: string) => {
      setStatuses((prev) =>
        prev.map((item) => {
          if (item.id !== statusId) return item;
          const prevRx = item.my_reaction || (item.liked_by_me ? '❤️' : null);
          const nextCounts: Record<string, number> = { ...(item.reaction_counts || {}) };
          if (prevRx && nextCounts[prevRx]) {
            nextCounts[prevRx] = Math.max(0, nextCounts[prevRx] - 1);
            if (nextCounts[prevRx] === 0) delete nextCounts[prevRx];
          }
          const isTogglingOff = prevRx === emoji;
          const nextMyRx = isTogglingOff ? null : emoji;
          if (nextMyRx) {
            nextCounts[nextMyRx] = (nextCounts[nextMyRx] || 0) + 1;
          }
          return {
            ...item,
            my_reaction: nextMyRx,
            reaction_counts: nextCounts,
            liked_by_me: nextMyRx === '❤️',
            likes_count: nextCounts['❤️'] ?? 0,
          };
        })
      );
    },
    []
  );

  const handleReactStatus = async (st: StatusRecord, emoji: string) => {
    const prevRx = st.my_reaction || (st.liked_by_me ? '❤️' : null);
    const removing = prevRx === emoji;
    applyLocalReaction(st.id, emoji);

    try {
      if (removing) {
        const { error } = await supabase
          .from('status_reactions')
          .delete()
          .eq('status_id', st.id)
          .eq('user_id', currentUser.id);
        if (error) throw error;
        showTimedViewerNotice('Reaction removed', 1400);
      } else {
        const { error } = await supabase
          .from('status_reactions')
          .upsert(
            { status_id: st.id, user_id: currentUser.id, reaction: emoji },
            { onConflict: 'status_id,user_id' }
          );
        if (error) throw error;
        showTimedViewerNotice(`Reacted ${emoji}`, 1600);
      }
    } catch (err) {
      // Roll back optimistic toggle on server error
      applyLocalReaction(st.id, emoji);
      showTimedViewerNotice(
        extractSupabaseErrorMessage(err, 'Could not save reaction.'),
        2200
      );
    }
  };

  const handleSendStatusReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeViewer || activeViewer.user_id === currentUser.id) return;
    const text = replyText.trim();
    if (!text || sendingReply) return;

    setSendingReply(true);
    try {
      const { data: convId, error: rpcErr } = await supabase.rpc(
        'get_or_create_direct_conversation',
        { p_other_user_id: activeViewer.user_id }
      );
      if (rpcErr || !convId) throw rpcErr || new Error('Could not open direct chat.');

      const snippetRaw =
        activeViewer.status_type === 'text'
          ? activeViewer.text_content || 'Text status'
          : activeViewer.caption || `${activeViewer.status_type === 'video' ? 'Video' : 'Photo'} status`;
      const snippet = snippetRaw.trim().slice(0, 120);
      const body = encodeStatusReplyPayload({
        statusId: activeViewer.id,
        statusOwnerId: activeViewer.user_id,
        statusOwnerName: activeViewer.profile?.full_name || 'Classmate',
        statusType: activeViewer.status_type,
        statusExcerpt: snippet,
        replyText: text,
      });

      const { error: msgErr } = await supabase.from('messages').insert({
        conversation_id: convId,
        sender_id: currentUser.id,
        message_type: 'text',
        body,
      });
      if (msgErr) throw msgErr;

      setReplyText('');
      setReplyFocused(false);
      replyInputRef.current?.blur();
      showTimedViewerNotice(
        `Reply sent to ${activeViewer.profile?.full_name?.split(' ')[0] || 'classmate'}!`
      );
      onReplySent?.();
    } catch (err) {
      showTimedViewerNotice(
        extractSupabaseErrorMessage(err, 'Could not send status reply.'),
        2600
      );
    } finally {
      setSendingReply(false);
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
      showTimedViewerNotice('Status link & text copied to share!');
    } catch {
      showTimedViewerNotice('Could not copy status link.');
    }
  };

  const handleDownloadStatusMedia = (st: StatusRecord) => {
    if (!st.signed_url) return;
    const ext = st.status_type === 'video' ? 'mp4' : 'jpg';
    const a = document.createElement('a');
    a.href = st.signed_url;
    a.download = `zacast-status-${st.id.slice(0, 8)}.${ext}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showTimedViewerNotice('Downloading status media...');
  };

  const handleMuteUser = async (userId: string) => {
    const { error } = await supabase
      .from('status_mutes')
      .upsert(
        { user_id: currentUser.id, muted_user_id: userId },
        { onConflict: 'user_id,muted_user_id' }
      );
    if (error) {
      showTimedViewerNotice(extractSupabaseErrorMessage(error, 'Could not mute user.'));
      return;
    }
    closeViewer();
    setMutedIds((prev) => new Set(prev).add(userId));
  };

  const handleUnmuteUser = async (userId: string) => {
    const { error } = await supabase
      .from('status_mutes')
      .delete()
      .eq('user_id', currentUser.id)
      .eq('muted_user_id', userId);
    if (error) {
      setErrorMsg(extractSupabaseErrorMessage(error, 'Could not unmute user.'));
      return;
    }
    setMutedIds((prev) => {
      const next = new Set(prev);
      next.delete(userId);
      return next;
    });
  };

  const handleDeleteOwnStatus = async (st: StatusRecord) => {
    setMyStatusActionTarget(null);
    if (activeViewer?.id === st.id) {
      goToNextStory();
    }
    setStatuses((prev) => prev.filter((item) => item.id !== st.id));

    if (st.storage_path) {
      await supabase.storage.from('status-media').remove([st.storage_path]);
    }
    await supabase.from('statuses').delete().eq('id', st.id).eq('user_id', currentUser.id);
  };

  const myStatuses = useMemo(
    () => activeStatuses.filter((s) => s.user_id === currentUser.id),
    [activeStatuses, currentUser.id]
  );

  const peerGroups = useMemo(
    () =>
      groupStatusesByAuthor(
        activeStatuses.filter((s) => s.user_id !== currentUser.id && !mutedIds.has(s.user_id))
      ),
    [activeStatuses, currentUser.id, mutedIds]
  );

  const recentGroups = useMemo(
    () => peerGroups.filter((g) => g.unviewedCount > 0),
    [peerGroups]
  );

  const viewedGroups = useMemo(
    () => peerGroups.filter((g) => g.unviewedCount === 0),
    [peerGroups]
  );

  const mutedUsersList = useMemo(() => {
    const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
    return Array.from(mutedIds).map((uid) => {
      const fromStatus = activeStatuses.find((s) => s.user_id === uid)?.profile;
      const prof = fromStatus || profileMap.get(uid);
      const count = activeStatuses.filter((s) => s.user_id === uid).length;
      return { userId: uid, profile: prof, activeCount: count };
    });
  }, [activeStatuses, allProfiles, mutedIds]);

  const activeCreatorFont =
    STATUS_FONT_PRESETS.find((f) => f.id === fontId) || STATUS_FONT_PRESETS[0];

  return (
    <div className="relative h-full w-full max-w-full overflow-hidden flex flex-col bg-[#F4F6F8] dark:bg-[#0B141A]">
      {showMyStatusView ? (
        /* WhatsApp-style "My status" management screen */
        <div className="relative flex flex-col h-full w-full max-w-full overflow-hidden">
          <div className="pt-safe min-h-14 px-2.5 sm:px-4 py-1 bg-[#0B2348] dark:bg-[#202C33] text-white flex items-center justify-between gap-2 shrink-0 border-b border-white/10 dark:border-[#2A3942]">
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
                    const rxTotal = Object.values(st.reaction_counts || {}).reduce((acc, n) => acc + n, 0);
                    const parsedText = parseStatusTextStyle(st.background_color);
                    return (
                      <div
                        key={st.id}
                        className="px-4 py-3 flex items-center gap-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => openStatusViewer(st)}
                          className="flex items-center gap-3.5 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          {st.status_type === 'text' ? (
                            <div
                              style={{ background: parsedText.background }}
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
                            <p className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                              <span className="tabular-nums">
                                {count} {count === 1 ? 'view' : 'views'}
                              </span>
                              {rxTotal > 0 && (
                                <span className="text-xs font-semibold text-[#087A45] dark:text-emerald-400 tabular-nums">
                                  · {rxTotal} {rxTotal === 1 ? 'reaction' : 'reactions'}
                                </span>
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
        <div className="relative h-full overflow-y-auto scroll-smooth-touch p-4 sm:p-6 pb-24">
          <div className="max-w-3xl mx-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-[#0B2348] dark:text-white">Status Updates</h2>
                <p className="text-xs text-slate-500">Updates disappear automatically after 24 hours</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openCreateWithType('image')}
                  aria-label="Add photo or video status"
                  className="min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] text-[#0B2348] dark:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-[#087A45]" /> Media
                </button>
                <button
                  type="button"
                  onClick={() => openCreateWithType('text')}
                  className="min-h-[42px] px-4 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> Add Status
                </button>
              </div>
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
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openStatusViewer(myStatuses[myStatuses.length - 1])}
                    className="px-2.5 py-1.5 rounded-lg bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-white text-xs font-semibold cursor-pointer"
                  >
                    Play
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMyStatusView(true)}
                    aria-label="Manage my statuses"
                    className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 shrink-0 cursor-pointer"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Recent Updates (Grouped per Author) */}
            <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">Recent Updates</h3>
                {recentGroups.length > 0 && (
                  <span className="text-[11px] font-semibold text-[#087A45] dark:text-[#00A884] tabular-nums">
                    {recentGroups.length} {recentGroups.length === 1 ? 'person' : 'people'}
                  </span>
                )}
              </div>
              {loading ? (
                <div className="p-6 text-center text-xs text-slate-500">Loading status updates...</div>
              ) : recentGroups.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No unseen updates right now.</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recentGroups.map((group) => {
                    const latest = group.items[group.items.length - 1];
                    return (
                      <button
                        key={group.userId}
                        type="button"
                        onClick={() => openUserGroupViewer(group)}
                        className="w-full px-4 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left cursor-pointer"
                      >
                        <Avatar
                          src={group.profile?.avatar_url}
                          name={group.profile?.full_name || 'Student'}
                          size="md"
                          hasActiveStatus
                          statusViewed={false}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">
                              {group.profile?.full_name || 'Student'}
                            </p>
                            <span className="text-[11px] font-semibold text-[#087A45] dark:text-[#00A884] shrink-0 tabular-nums">
                              {group.items.length > 1
                                ? `${group.unviewedCount}/${group.items.length} new`
                                : 'New'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">
                            {formatTimeShort(latest.created_at)} · {formatStatusExpiryRemaining(latest.expires_at, nowMs)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Viewed Updates (Grouped per Author) */}
            {viewedGroups.length > 0 && (
              <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
                  <h3 className="text-xs font-bold text-slate-500">Viewed Updates</h3>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {viewedGroups.map((group) => {
                    const latest = group.items[group.items.length - 1];
                    return (
                      <button
                        key={group.userId}
                        type="button"
                        onClick={() => openUserGroupViewer(group)}
                        className="w-full px-4 py-3 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left cursor-pointer"
                      >
                        <div className="p-0.5 rounded-full border-2 border-slate-300 dark:border-slate-600 shrink-0">
                          <Avatar src={group.profile?.avatar_url} name={group.profile?.full_name || 'Student'} size="md" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 truncate">
                            {group.profile?.full_name || 'Student'}
                          </p>
                          <p className="text-xs text-slate-500">
                            {formatTimeShort(latest.created_at)}
                            {group.items.length > 1 ? ` · ${group.items.length} updates` : ''}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Muted Updates (Unmute Management) */}
            {mutedUsersList.length > 0 && (
              <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setMutedExpanded((v) => !v)}
                  className="w-full px-4 py-3 flex items-center justify-between text-left cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <span className="text-xs font-bold text-slate-500">
                    Muted Updates ({mutedUsersList.length})
                  </span>
                  {mutedExpanded ? (
                    <ChevronUp className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  )}
                </button>
                {mutedExpanded && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                    {mutedUsersList.map((m) => (
                      <div key={m.userId} className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0 opacity-75">
                          <Avatar
                            src={m.profile?.avatar_url}
                            name={m.profile?.full_name || 'Classmate'}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 truncate">
                              {m.profile?.full_name || 'Classmate'}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {m.activeCount > 0 ? `${m.activeCount} active update(s)` : 'Muted'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleUnmuteUser(m.userId)}
                          className="min-h-[36px] px-3 rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          Unmute
                        </button>
                      </div>
                    ))}
                  </div>
                )}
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
                  openStatusViewer(target);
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
                <button type="button" onClick={() => setCreateOpen(false)} aria-label="Close creator" className="cursor-pointer p-1">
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
                  <div className="relative">
                    <textarea
                      rows={4}
                      maxLength={MAX_STATUS_TEXT_LENGTH}
                      value={textContent}
                      onChange={(e) => setTextContent(e.target.value)}
                      placeholder="Share an update with your classmates..."
                      style={{ background: bgStyle }}
                      className={`w-full rounded-2xl p-4 pb-7 text-white placeholder-white/75 text-base text-center focus:outline-none ${activeCreatorFont.className}`}
                    />
                    <span className="absolute bottom-2 right-3 text-[10px] font-mono text-white/80 tabular-nums">
                      {textContent.length}/{MAX_STATUS_TEXT_LENGTH}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-500 mr-1">Style:</span>
                      {BG_SWATCHES.map((swatch) => (
                        <button
                          key={swatch.id}
                          type="button"
                          aria-label={swatch.label}
                          title={swatch.label}
                          onClick={() => setBgStyle(swatch.value)}
                          style={{ background: swatch.value }}
                          className={`w-7 h-7 rounded-full cursor-pointer border border-white/40 ${
                            bgStyle === swatch.value ? 'ring-2 ring-offset-2 ring-[#087A45]' : ''
                          }`}
                        />
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-slate-500 inline-flex items-center gap-1 mr-1">
                        <Type className="w-3.5 h-3.5" /> Font:
                      </span>
                      {STATUS_FONT_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setFontId(preset.id)}
                          className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer transition-colors ${
                            fontId === preset.id
                              ? 'bg-[#087A45] text-white font-bold'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-xs text-slate-500 mr-0.5">Quick Prompts:</span>
                      {[
                        { label: 'Ask Me Anything', text: 'Ask me anything about today’s classes or assignments! 👇' },
                        { label: 'Class Alert', text: '📢 Reminder: Lecture holds today — please come with your notes.' },
                        { label: 'Study Tip', text: '💡 Study Tip: Review past questions 30 minutes daily!' },
                        { label: "Juma'at", text: "Juma'at Mubarak to all ZACAST classmates! 🕌" },
                      ].map((tpl) => (
                        <button
                          key={tpl.label}
                          type="button"
                          onClick={() => setTextContent(tpl.text)}
                          className="px-2.5 py-1 rounded-lg bg-[#E6F4EC] dark:bg-emerald-950/40 text-[#087A45] dark:text-emerald-300 text-[11px] font-semibold hover:opacity-90 cursor-pointer"
                        >
                          {tpl.label}
                        </button>
                      ))}
                    </div>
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

      {/* Fullscreen Story Carousel Status Viewer */}
      <AnimatePresence>
        {activeViewer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            role="dialog"
            aria-label="Status story viewer"
            className="fixed inset-0 z-50 bg-black text-white overflow-hidden select-none"
          >
            {/* Fullscreen Media / Text Layer (hold to pause, tap sides to prev/next) */}
            <div
              className="absolute inset-0 flex items-center justify-center bg-black"
              onPointerDown={() => setStoryPaused(true)}
              onPointerUp={() => setStoryPaused(false)}
              onPointerCancel={() => setStoryPaused(false)}
              onClick={(e) => {
                if (activeViewer.status_type === 'video' && viewerVideoRef.current) {
                  if (viewerVideoRef.current.paused) {
                    void viewerVideoRef.current.play();
                    setVideoPaused(false);
                  } else {
                    viewerVideoRef.current.pause();
                    setVideoPaused(true);
                  }
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
                if (relX < 0.28) goToPrevStory();
                else if (relX > 0.72) goToNextStory();
              }}
            >
              {activeViewer.status_type === 'text' ? (
                (() => {
                  const parsed = parseStatusTextStyle(activeViewer.background_color);
                  return (
                    <div
                      style={{ background: parsed.background }}
                      className={`w-full h-full flex items-center justify-center p-8 text-center text-2xl sm:text-3xl leading-relaxed ${parsed.fontClass}`}
                    >
                      <p className="max-w-xl break-words drop-shadow-sm">{activeViewer.text_content}</p>
                    </div>
                  );
                })()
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
                          el.muted = true;
                          setVideoMuted(true);
                          void el.play().catch(() => {});
                        });
                      }
                    }}
                    src={activeViewer.signed_url}
                    autoPlay
                    playsInline
                    muted={videoMuted}
                    onEnded={() => goToNextStory()}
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

            {/* Previous / Next Story Side Arrows */}
            {viewerReel.length > 1 && (
              <>
                {viewerIndex > 0 && (
                  <button
                    type="button"
                    onClick={goToPrevStory}
                    aria-label="Previous status"
                    className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/45 hover:bg-black/70 items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={goToNextStory}
                  aria-label="Next status"
                  className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/45 hover:bg-black/70 items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}

            {/* Top WhatsApp-Style Segmented Progress Bars + Header Overlay */}
            <div className="absolute top-0 inset-x-0 z-20 pt-safe bg-gradient-to-b from-black/85 via-black/45 to-transparent">
              <div className="px-3 pt-2 flex items-center gap-1">
                {viewerReel.map((seg, idx) => {
                  const pct =
                    idx < viewerIndex
                      ? 100
                      : idx > viewerIndex
                        ? 0
                        : activeViewer.status_type === 'video'
                          ? 100
                          : storyProgress;
                  return (
                    <div key={seg.id} className="flex-1 h-1 rounded-full bg-white/30 overflow-hidden">
                      <div
                        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                        className="h-full bg-white rounded-full transition-[width] duration-75"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={closeViewer}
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
                      {viewerReel.length > 1 ? ` · ${viewerIndex + 1}/${viewerReel.length}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {activeViewer.status_type !== 'video' ? (
                    <button
                      type="button"
                      onClick={() => setStoryPaused((p) => !p)}
                      aria-label={storyPaused ? 'Resume story' : 'Pause story'}
                      className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                    >
                      {storyPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                    </button>
                  ) : (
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
                  {activeViewer.status_type !== 'text' && activeViewer.signed_url && (
                    <button
                      type="button"
                      onClick={() => handleDownloadStatusMedia(activeViewer)}
                      aria-label="Download status media"
                      className="p-2 rounded-full hover:bg-white/15 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                    </button>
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

            {/* Bottom Caption, Direct DM Reply, Like, Share & Multi-Emoji Reactions */}
            <div className="absolute bottom-0 inset-x-0 z-20 px-4 pb-5 pt-10 pb-safe bg-gradient-to-t from-black/90 via-black/60 to-transparent text-center space-y-2.5">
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

              {/* Direct DM Reply Box (for peer statuses) */}
              {activeViewer.user_id !== currentUser.id && (
                <form
                  onSubmit={handleSendStatusReply}
                  className="max-w-md mx-auto flex items-center gap-2"
                >
                  <input
                    ref={replyInputRef}
                    type="text"
                    value={replyText}
                    onFocus={() => setReplyFocused(true)}
                    onBlur={() => setReplyFocused(false)}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={`Reply to ${activeViewer.profile?.full_name?.split(' ')[0] || 'classmate'}...`}
                    className="flex-1 min-h-[40px] px-4 rounded-full bg-white/15 placeholder-white/70 text-white text-xs sm:text-sm border border-white/20 focus:outline-none focus:bg-white/20"
                  />
                  <button
                    type="submit"
                    disabled={!replyText.trim() || sendingReply}
                    aria-label="Send reply"
                    className="w-10 h-10 rounded-full bg-[#087A45] hover:bg-[#066337] disabled:opacity-45 text-white flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              )}

              {/* Primary Like & Share Action Row */}
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleReactStatus(activeViewer, '❤️')}
                  className={`min-h-[40px] px-4 rounded-full font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 ${
                    activeViewer.my_reaction === '❤️' || activeViewer.liked_by_me
                      ? 'bg-red-500 text-white shadow-lg'
                      : 'bg-white/15 hover:bg-white/25 text-white backdrop-blur-xs'
                  }`}
                >
                  <Heart
                    className={`w-4 h-4 ${
                      activeViewer.my_reaction === '❤️' || activeViewer.liked_by_me ? 'fill-white' : ''
                    }`}
                  />
                  <span>{activeViewer.my_reaction === '❤️' || activeViewer.liked_by_me ? 'Liked' : 'Like'}</span>
                  {(activeViewer.likes_count || 0) > 0 && (
                    <span className="ml-0.5 tabular-nums">({activeViewer.likes_count})</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleShareStatus(activeViewer)}
                  className="min-h-[40px] px-4 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-1.5 backdrop-blur-xs cursor-pointer active:scale-95"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share</span>
                </button>

                {(activeViewer.text_content || activeViewer.caption) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const txt = activeViewer.text_content || activeViewer.caption || '';
                        toggleStarMessage(currentUser.id, {
                          id: `status-${activeViewer.id}`,
                          conversationId: '',
                          chatTitle: 'Status Quote',
                          senderName: activeViewer.profile?.full_name || 'Student',
                          body: txt,
                          messageType: 'text',
                          createdAt: activeViewer.created_at,
                        });
                        showTimedViewerNotice('Saved to Bookmarks Vault!');
                      }}
                      className="min-h-[40px] px-3.5 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-1.5 backdrop-blur-xs cursor-pointer active:scale-95"
                    >
                      <Bookmark className="w-4 h-4" />
                      <span>Save</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const txt = activeViewer.text_content || activeViewer.caption || '';
                        try {
                          await navigator.clipboard?.writeText(txt);
                          showTimedViewerNotice('Status text copied!');
                        } catch {
                          showTimedViewerNotice('Copy unavailable.');
                        }
                      }}
                      aria-label="Copy status text"
                      className="min-h-[40px] px-3 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-1 backdrop-blur-xs cursor-pointer active:scale-95"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>

              {activeViewer.user_id === currentUser.id ? (
                <div className="max-w-md mx-auto bg-white/12 backdrop-blur-xs rounded-2xl p-3 text-left text-xs space-y-2">
                  <p className="font-semibold flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5" /> Viewed by {viewersList.length}
                    </span>
                    <span className="inline-flex items-center gap-2 text-white/90 flex-wrap">
                      {Object.entries(activeViewer.reaction_counts || {}).length === 0 ? (
                        <span className="inline-flex items-center gap-1 text-red-300">
                          <Heart className="w-3.5 h-3.5 fill-red-400 text-red-400" /> 0 reactions
                        </span>
                      ) : (
                        Object.entries(activeViewer.reaction_counts || {}).map(([em, cnt]) => (
                          <span key={em} className="inline-flex items-center gap-0.5 font-semibold">
                            <span>{em}</span>
                            <span className="tabular-nums">{cnt}</span>
                          </span>
                        ))
                      )}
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
                  {QUICK_REACTION_EMOJIS.filter((e) => e !== '❤️').map((em) => {
                    const isSelected = activeViewer.my_reaction === em;
                    const count = activeViewer.reaction_counts?.[em] || 0;
                    return (
                      <button
                        key={em}
                        type="button"
                        onClick={() => void handleReactStatus(activeViewer, em)}
                        aria-pressed={isSelected}
                        className={`min-w-[40px] h-10 px-2.5 rounded-full text-base inline-flex items-center justify-center gap-1 cursor-pointer active:scale-110 transition-transform ${
                          isSelected
                            ? 'bg-[#087A45] ring-2 ring-white text-white shadow-md'
                            : 'bg-white/15 hover:bg-white/25 text-white'
                        }`}
                      >
                        <span>{em}</span>
                        {count > 0 && <span className="text-[11px] font-bold tabular-nums">{count}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
