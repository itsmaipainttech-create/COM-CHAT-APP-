/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  CalendarClock,
  CircleDot,
  FileText,
  GraduationCap,
  Lock,
  MessageSquare,
  Phone,
  Shield,
  User,
  Users,
  WifiOff,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Capacitor } from '@capacitor/core';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePWAInstall } from './hooks/usePWAInstall';
import {
  claimPendingStudentMessages,
  clearDepartmentSelection,
  DEFAULT_CS_DEPARTMENT,
  fetchDepartments,
  getDefaultZacastLogoUrl,
  getHighestRole,
  getRoleDisplayLabel,
  isEntityVisibleToUser,
  isProfileInUserScope,
  normalizeStrictProgrammeLevel,
  resolveBrandLogoUrl,
  supabase,
} from './lib/supabase';
import { getAppLockConfig, isAppLockEnabled } from './lib/appLock';
import { initFontPreferences } from './lib/fontPreferences';
import { playMessageNotificationSound, unlockCallAudio } from './lib/callSounds';
import {
  getEffectiveClearedAt,
  loadCachedChatMessages,
  mergeCachedAndRemoteMessages,
  saveCachedChatMessages,
} from './lib/offlineChatCache';
import { formatMessagePreview } from './lib/pollCodec';
import type {
  AppRole,
  CallType,
  ConversationSummary,
  DepartmentRecord,
  MainTab,
  MessageRecord,
  NotificationRecord,
  Profile,
  UserPreferences,
} from './types/database';
import { SplashScreen } from './components/SplashScreen';
import { PWAInstallScreen } from './components/PWAInstallScreen';
import { PermissionPromptModal } from './components/PermissionPromptModal';
import { AppLockScreen } from './components/AppLockScreen';
import { OfflineScreen } from './components/OfflineScreen';
import { AuthScreen } from './components/AuthScreen';
import { ChatsPanel } from './components/ChatsPanel';
import { ChatRoom } from './components/ChatRoom';
import { AIChatPanel } from './components/AIChatPanel';
import { GroupsPanel } from './components/GroupsPanel';
import { StatusPanel } from './components/StatusPanel';
import { CallsPanel } from './components/CallsPanel';
import { CallOverlay, type ActiveCallSession } from './components/CallOverlay';
import { DocumentsPanel } from './components/DocumentsPanel';
import { DirectoryPanel } from './components/DirectoryPanel';
import { NotificationsPanel } from './components/NotificationsPanel';
import { ProfileSettingsPanel } from './components/ProfileSettingsPanel';
import { AdminDashboard } from './components/AdminDashboard';
import { LecturerHubPanel } from './components/LecturerHubPanel';
import { UserProfileModal } from './components/UserProfileModal';
import { Avatar } from './components/Avatar';
import { AutoPWAInstallPrompt, PWAInstallButton } from './components/PWAInstallButton';
import { StudentToolsModal, type StudentToolTab } from './components/StudentToolsModal';
import { StudentIdCardModal } from './components/StudentIdCardModal';
import { TransparentLogo } from './components/TransparentLogo';

const CACHED_CONVERSATIONS_KEY = 'zacast_cached_conversations_v1';
const CACHED_PROFILE_KEY = 'zacast_cached_profile_v1';
const CACHED_ROLES_KEY = 'zacast_cached_roles_v1';
const CACHED_PREFS_KEY = 'zacast_cached_prefs_v1';
const CACHED_ALL_PROFILES_KEY = 'zacast_cached_all_profiles_v1';

function readCachedJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const { isInstalled } = usePWAInstall();
  const [showInstallGate, setShowInstallGate] = useState<boolean>(() => {
    if (Capacitor.isNativePlatform()) return false;
    return sessionStorage.getItem('zacast_install_gate_seen') !== '1';
  });
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([DEFAULT_CS_DEPARTMENT]);

  const { isOnline, showOfflineIndicator, isChecking, recheckConnection } = useOnlineStatus();
  const [viewCachedOffline, setViewCachedOffline] = useState(false);

  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(() => readCachedJson<Profile | null>(CACHED_PROFILE_KEY, null));
  const [roles, setRoles] = useState<AppRole[]>(() => readCachedJson<AppRole[]>(CACHED_ROLES_KEY, ['user']));
  const [preferences, setPreferences] = useState<UserPreferences | null>(() =>
    readCachedJson<UserPreferences | null>(CACHED_PREFS_KEY, null)
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('zacast_theme') as 'light' | 'dark') || 'light';
  });

  const [activeTab, setActiveTab] = useState<MainTab>('chats');
  const [conversations, setConversations] = useState<ConversationSummary[]>(() =>
    readCachedJson<ConversationSummary[]>(CACHED_CONVERSATIONS_KEY, [])
  );
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [aiPrefillPrompt, setAiPrefillPrompt] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [allProfiles, setAllProfiles] = useState<Profile[]>(() =>
    readCachedJson<Profile[]>(CACHED_ALL_PROFILES_KEY, [])
  );
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [activeStatusUserIds, setActiveStatusUserIds] = useState<Set<string>>(new Set());
  const [blockedUserIds, setBlockedUserIds] = useState<Set<string>>(new Set());
  const [profileModalTarget, setProfileModalTarget] = useState<Profile | null>(null);
  const [loadingChats, setLoadingChats] = useState(false);
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [liveOnlineUserIds, setLiveOnlineUserIds] = useState<Set<string>>(new Set());
  const [isAppLocked, setIsAppLocked] = useState(false);
  const [appLockEnabled, setAppLockEnabled] = useState(false);
  const [studentToolsOpen, setStudentToolsOpen] = useState(false);
  const [studentToolsTab, setStudentToolsTab] = useState<StudentToolTab>('timetable');
  const [studentIdCardOpen, setStudentIdCardOpen] = useState(false);

  const lockCheckedUserRef = useRef<string | null>(null);
  const hiddenSinceRef = useRef<number | null>(null);
  const convDebounceRef = useRef<number | null>(null);
  const selectedConvIdRef = useRef<string | null>(null);
  const profileRef = useRef<Profile | null>(null);
  const allProfilesRef = useRef<Profile[]>([]);

  useEffect(() => {
    selectedConvIdRef.current = selectedConvId;
  }, [selectedConvId]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    allProfilesRef.current = allProfiles;
  }, [allProfiles]);

  const globalRole = useMemo(() => getHighestRole(roles), [roles]);
  const isAdmin = globalRole === 'super_admin' || globalRole === 'admin';

  // Active Department Branding (switches to Dept Logo only once user has a Department profile)
  const activeDepartment = useMemo(() => {
    if (!profile) return DEFAULT_CS_DEPARTMENT;
    const matched = departments.find(
      (d) =>
        (profile.department_id && d.id === profile.department_id) ||
        d.name.toLowerCase() === (profile.department || '').toLowerCase()
    );
    return matched || DEFAULT_CS_DEPARTMENT;
  }, [departments, profile]);

  const activeBrandLogo = profile
    ? resolveBrandLogoUrl(activeDepartment.logo_url)
    : getDefaultZacastLogoUrl();
  const activeBrandTitle =
    !profile || activeDepartment.name === 'Computer Science'
      ? 'ZACAST STUDENT CONNECT'
      : `${activeDepartment.name.toUpperCase()} CONNECT`;

  // Strictly scoped profiles for current user's Department & ND Level (no 'All'-lecturer bypass)
  const scopedProfiles = useMemo(() => {
    if (!profile) return allProfiles;
    return allProfiles.filter((p) => isProfileInUserScope(profile, p, globalRole));
  }, [allProfiles, globalRole, profile]);

  const syncAppLockFlag = useCallback((uid: string | null) => {
    setAppLockEnabled(isAppLockEnabled(uid));
  }, []);

  // Apply light/dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('zacast_theme', theme);
  }, [theme]);

  // Apply saved App & Chat Google Fonts
  useEffect(() => {
    initFontPreferences(profile?.id || authUserId || undefined);
  }, [authUserId, profile?.id]);

  // Unlock Web Audio ringtone engine on first gesture
  useEffect(() => {
    const unlock = () => unlockCallAudio();
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Native Android Capacitor initialization (SplashScreen once, StatusBar synced, clean backButton listener)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    void (async () => {
      try {
        const { SplashScreen: CapSplash } = await import('@capacitor/splash-screen');
        await CapSplash.hide();
      } catch {
        // Not running in native shell
      }
    })();
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    void (async () => {
      try {
        const { StatusBar, Style } = await import('@capacitor/status-bar');
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setBackgroundColor({ color: theme === 'dark' ? '#202C33' : '#00843D' });
        await StatusBar.setStyle({ style: Style.Dark });
      } catch {
        // Ignore
      }
    })();
  }, [theme]);

  const navStateRef = useRef({ activeTab, aiChatOpen, profileModalTarget, selectedConvId });
  useEffect(() => {
    navStateRef.current = { activeTab, aiChatOpen, profileModalTarget, selectedConvId };
  }, [activeTab, aiChatOpen, profileModalTarget, selectedConvId]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let removeBackListener: (() => void) | undefined;
    let disposed = false;
    void (async () => {
      try {
        const { App: CapApp } = await import('@capacitor/app');
        const listener = await CapApp.addListener('backButton', ({ canGoBack }) => {
          const state = navStateRef.current;
          if (state.profileModalTarget) {
            setProfileModalTarget(null);
          } else if (state.selectedConvId) {
            setSelectedConvId(null);
          } else if (state.aiChatOpen) {
            setAiChatOpen(false);
          } else if (state.activeTab !== 'chats') {
            setActiveTab('chats');
          } else if (canGoBack) {
            window.history.back();
          } else {
            void CapApp.exitApp();
          }
        });
        if (disposed) {
          void listener.remove();
        } else {
          removeBackListener = () => void listener.remove();
        }
      } catch {
        // Ignore
      }
    })();
    return () => {
      disposed = true;
      removeBackListener?.();
    };
  }, []);

  // Auth listener & initial app-lock check
  useEffect(() => {
    const applyAuthUser = (uid: string | null) => {
      setAuthUserId(uid);
      setAuthReady(true);
      syncAppLockFlag(uid);
      if (!uid) {
        lockCheckedUserRef.current = null;
        setIsAppLocked(false);
        return;
      }
      if (lockCheckedUserRef.current !== uid) {
        lockCheckedUserRef.current = uid;
        if (isAppLockEnabled(uid)) {
          setIsAppLocked(true);
        }
      }
    };

    void supabase.auth.getSession().then(({ data }) => {
      applyAuthUser(data.session?.user?.id || null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      applyAuthUser(session?.user?.id || null);
    });
    return () => sub.subscription.unsubscribe();
  }, [syncAppLockFlag]);

  // Auto-lock when app goes to background and returns
  useEffect(() => {
    if (!authUserId) return;

    const handleHidden = () => {
      if (!hiddenSinceRef.current) hiddenSinceRef.current = Date.now();
    };
    const handleVisible = () => {
      const cfg = getAppLockConfig(authUserId);
      if (cfg?.enabled && cfg.autoLockSeconds >= 0 && hiddenSinceRef.current) {
        const elapsedMs = Date.now() - hiddenSinceRef.current;
        if (elapsedMs >= cfg.autoLockSeconds * 1000) {
          setIsAppLocked(true);
        }
      }
      hiddenSinceRef.current = null;
    };

    const onVisibility = () => {
      if (document.hidden) handleHidden();
      else handleVisible();
    };
    document.addEventListener('visibilitychange', onVisibility);

    let removeCapListener: (() => void) | undefined;
    if (Capacitor.isNativePlatform()) {
      void (async () => {
        try {
          const { App: CapApp } = await import('@capacitor/app');
          const listener = await CapApp.addListener('appStateChange', ({ isActive }) => {
            if (!isActive) handleHidden();
            else handleVisible();
          });
          removeCapListener = () => void listener.remove();
        } catch {
          // Ignore
        }
      })();
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      removeCapListener?.();
    };
  }, [authUserId]);

  const loadActiveStatusUsers = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('statuses')
        .select('user_id, department_id, programme_level')
        .gt('expires_at', new Date().toISOString());
      const curProf = profileRef.current;
      const filtered = (data || []).filter((row) => {
        if (!curProf) return true;
        return isEntityVisibleToUser(curProf, globalRole, row, { allowNullDeptBroadcast: false });
      });
      setActiveStatusUserIds(new Set(filtered.map((r) => r.user_id)));
    } catch {
      // Ignore
    }
  }, [globalRole]);

  const loadBlockedUsers = useCallback(async (uid: string) => {
    try {
      const { data } = await supabase
        .from('blocked_users')
        .select('blocked_id')
        .eq('blocker_id', uid);
      setBlockedUserIds(new Set((data || []).map((r) => r.blocked_id)));
    } catch {
      // Ignore
    }
  }, []);

  const loadUserContext = useCallback(async (uid: string) => {
    try {
      const [{ data: prof }, { data: roleRows }, { data: prefRow }, { data: dirProfiles }, deptList] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
        supabase.from('user_roles').select('role').eq('user_id', uid),
        supabase.from('user_preferences').select('*').eq('user_id', uid).maybeSingle(),
        supabase.from('profiles').select('*').eq('account_status', 'active').order('full_name'),
        fetchDepartments(),
      ]);

      setDepartments(deptList);

      if (prof) {
        profileRef.current = prof as Profile;
        setProfile(prof as Profile);
        try {
          localStorage.setItem(CACHED_PROFILE_KEY, JSON.stringify(prof));
        } catch {
          // Ignore cache write errors
        }
        if (localStorage.getItem(`zacast_perms_prompted_v1:${uid}`) !== '1') {
          setShowPermissionModal(true);
        }
      }
      if (roleRows) {
        const resolvedRoles = roleRows.map((r) => r.role as AppRole);
        setRoles(resolvedRoles);
        try {
          localStorage.setItem(CACHED_ROLES_KEY, JSON.stringify(resolvedRoles));
        } catch {
          // Ignore cache write errors
        }
      }
      if (prefRow) {
        const p = prefRow as UserPreferences;
        setPreferences(p);
        try {
          localStorage.setItem(CACHED_PREFS_KEY, JSON.stringify(p));
        } catch {
          // Ignore cache write errors
        }
        if (p.theme === 'dark' || p.theme === 'light') {
          setTheme(p.theme);
        }
      }
      if (dirProfiles) {
        setAllProfiles(dirProfiles as Profile[]);
        try {
          localStorage.setItem(CACHED_ALL_PROFILES_KEY, JSON.stringify(dirProfiles));
        } catch {
          // Ignore cache write errors
        }
      }
    } catch {
      // Retain offline cached state if network call fails
    }
  }, []);

  const loadConversations = useCallback(async (uid: string) => {
    if (
      !isOnline ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    ) {
      setLoadingChats(false);
      return;
    }
    setLoadingChats(true);
    try {
      const { data: memberships, error: memErr } = await supabase
        .from('conversation_members')
        .select('conversation_id, member_role, muted_until, is_archived, is_pinned, cleared_at')
        .eq('user_id', uid);

      if (memErr) throw memErr;
      if (!memberships || memberships.length === 0) {
        setConversations([]);
        localStorage.setItem(CACHED_CONVERSATIONS_KEY, '[]');
        return;
      }

      const convIds = memberships.map((m) => m.conversation_id);
      const [
        { data: convRows },
        { data: allMembers },
        { data: groupRows },
        { data: myGroupMemberships },
        { data: lastMsgs },
      ] = await Promise.all([
        supabase.from('conversations').select('*').in('id', convIds),
        supabase
          .from('conversation_members')
          .select('conversation_id, user_id, profile:profiles!conversation_members_user_id_fkey(*)')
          .in('conversation_id', convIds),
        supabase.from('groups').select('*').in('conversation_id', convIds),
        supabase.from('group_members').select('group_id, group_role').eq('user_id', uid),
        supabase
          .from('messages')
          .select(
            '*, sender:profiles!messages_sender_id_fkey(id, full_name, avatar_url, admission_number), attachments:message_attachments(*), reactions:message_reactions(*), receipts:message_receipts(*)'
          )
          .in('conversation_id', convIds)
          .order('created_at', { ascending: false })
          .limit(300),
      ]);

      // Proactively persist recent messages for every conversation locally for offline viewing
      if (lastMsgs && lastMsgs.length > 0) {
        const byConv = new Map<string, MessageRecord[]>();
        for (const rawMsg of lastMsgs as MessageRecord[]) {
          const list = byConv.get(rawMsg.conversation_id) || [];
          list.push(rawMsg);
          byConv.set(rawMsg.conversation_id, list);
        }
        for (const [cId, msgs] of byConv.entries()) {
          const merged = mergeCachedAndRemoteMessages(
            loadCachedChatMessages(cId),
            msgs
          );
          saveCachedChatMessages(cId, merged);
        }
      }

      const groupByConv = new Map((groupRows || []).map((g) => [g.conversation_id, g]));
      const myGroupRoleMap = new Map(
        (myGroupMemberships || []).map((gm) => [gm.group_id, gm.group_role as 'leader' | 'member'])
      );
      const memByConv = new Map(memberships.map((m) => [m.conversation_id, m]));
      const nowIso = new Date().toISOString();

      const activeProfile = profileRef.current;
      const myLevel = normalizeStrictProgrammeLevel(activeProfile?.programme_level);
      const myDeptId = activeProfile?.department_id;

      const summaries: ConversationSummary[] = (convRows || [])
        .map((c) => {
          const myMem = memByConv.get(c.id);
          const membersForConv = (allMembers || []).filter((m) => m.conversation_id === c.id);
          const otherMember = membersForConv.find((m) => m.user_id !== uid);
          const otherProfile = (otherMember?.profile as unknown as Profile) || null;
          const convMsgsAll = (lastMsgs || []).filter(
            (m) => m.conversation_id === c.id && (!m.expires_at || m.expires_at > nowIso)
          );
          const effectiveClearedAt = getEffectiveClearedAt(myMem?.cleared_at, c.id, uid);
          const convMsgs = effectiveClearedAt
            ? convMsgsAll.filter((m) => m.created_at > effectiveClearedAt)
            : convMsgsAll;
          const latestMsg = convMsgs[0] || null;
          const isCurrentlyOpen = selectedConvIdRef.current === c.id;
          const unreadCount = isCurrentlyOpen
            ? 0
            : convMsgs.filter(
                (m) =>
                  m.sender_id !== uid &&
                  !(m.receipts || []).some(
                    (r: { user_id: string; read_at: string | null }) => r.user_id === uid && r.read_at
                  )
              ).length;

          const grp = groupByConv.get(c.id);
          const resolvedMyGroupRole: 'leader' | 'member' = grp
            ? myGroupRoleMap.get(grp.id) ??
              (myMem?.member_role === 'owner' || myMem?.member_role === 'moderator' ? 'leader' : 'member')
            : 'member';

          return {
            ...c,
            other_user: otherProfile,
            group: grp
              ? {
                  ...grp,
                  member_count: membersForConv.length,
                  my_group_role: resolvedMyGroupRole,
                }
              : null,
            last_message: latestMsg,
            last_message_at: latestMsg ? latestMsg.created_at : c.created_at,
            member_state: myMem
              ? {
                  is_pinned: myMem.is_pinned,
                  is_archived: myMem.is_archived,
                  muted_until: myMem.muted_until,
                  cleared_at: effectiveClearedAt,
                  member_role: myMem.member_role as 'member' | 'moderator' | 'owner',
                }
              : effectiveClearedAt
                ? {
                    is_pinned: false,
                    is_archived: false,
                    muted_until: null,
                    cleared_at: effectiveClearedAt,
                    member_role: 'member',
                  }
                : undefined,
            unread_count: unreadCount,
          };
        })
        .filter((summary) => {
          if (!activeProfile || globalRole === 'super_admin') return true;
          if (summary.conversation_type === 'group' && summary.group) {
            return isEntityVisibleToUser(activeProfile, globalRole, summary.group, {
              allowNullDeptBroadcast: true,
            });
          }
          if (summary.conversation_type === 'direct' && summary.other_user) {
            if (isProfileInUserScope(activeProfile, summary.other_user, globalRole)) {
              return true;
            }
            // Allow Super Admin-initiated direct support chats explicitly stamped to this student's dept + ND
            const convDept = (summary as { department_id?: string | null }).department_id;
            const convLevel = (summary as { programme_level?: string | null }).programme_level;
            return Boolean(
              convDept &&
                myDeptId &&
                convDept === myDeptId &&
                convLevel &&
                normalizeStrictProgrammeLevel(convLevel) === myLevel
            );
          }
          return true;
        });

      setConversations(summaries);
      try {
        localStorage.setItem(CACHED_CONVERSATIONS_KEY, JSON.stringify(summaries));
      } catch {
        // Ignore cache write errors
      }
    } catch {
      // Keep locally saved conversations intact when offline or transient network error occurs
    } finally {
      setLoadingChats(false);
    }
  }, [globalRole, isOnline]);

  const loadNotifications = useCallback(async (uid: string) => {
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('recipient_id', uid)
      .order('created_at', { ascending: false })
      .limit(60);
    setNotifications((data || []) as NotificationRecord[]);
  }, []);

  // Load initial data when signed in (+ ensure profileRef is loaded before scoped queries)
  useEffect(() => {
    if (!authReady) return;
    if (!authUserId) {
      setProfile(null);
      return;
    }
    if (!isOnline) return;
    let cancelled = false;
    void (async () => {
      await loadUserContext(authUserId);
      if (cancelled) return;
      void claimPendingStudentMessages().then((claimedCount) => {
        if (!cancelled && claimedCount > 0) {
          void loadConversations(authUserId);
        }
      });
      void loadConversations(authUserId);
      void loadNotifications(authUserId);
      void loadActiveStatusUsers();
      void loadBlockedUsers(authUserId);
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, authUserId, isOnline, loadActiveStatusUsers, loadBlockedUsers, loadConversations, loadNotifications, loadUserContext]);

  // Online presence heartbeat & Realtime subscriptions
  useEffect(() => {
    if (!authUserId || !isOnline) return;

    void supabase
      .from('profiles')
      .update({ is_online: true, last_seen_at: new Date().toISOString() })
      .eq('id', authUserId);

    const presenceChannel = supabase.channel('zacast-presence', {
      config: { presence: { key: authUserId } },
    });

    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        const state = presenceChannel.presenceState<{ user_id?: string }>();
        const onlineSet = new Set<string>();
        for (const [key, presences] of Object.entries(state)) {
          if (key) onlineSet.add(key);
          for (const p of presences) {
            if (p?.user_id) onlineSet.add(p.user_id);
          }
        }
        setLiveOnlineUserIds(onlineSet);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await presenceChannel.track({
            user_id: authUserId,
            online_at: new Date().toISOString(),
          });
        }
      });

    const heartbeatTimer = window.setInterval(() => {
      void supabase
        .from('profiles')
        .update({ is_online: true, last_seen_at: new Date().toISOString() })
        .eq('id', authUserId);
    }, 60_000);

    const handleBeforeUnload = () => {
      void supabase
        .from('profiles')
        .update({ is_online: false, last_seen_at: new Date().toISOString() })
        .eq('id', authUserId);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    const scheduleConvRefresh = () => {
      if (convDebounceRef.current) window.clearTimeout(convDebounceRef.current);
      convDebounceRef.current = window.setTimeout(() => {
        void loadConversations(authUserId);
      }, 300);
    };

    const convChannel = supabase
      .channel(`user-sync:${authUserId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, scheduleConvRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members' }, scheduleConvRefresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, (payload) => {
        const updated = payload.new as Partial<Profile> | null;
        if (!updated?.id) return;
        setAllProfiles((prev) =>
          prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
        );
        setConversations((prev) =>
          prev.map((c) => {
            if (!c.other_user || c.other_user.id !== updated.id) return c;
            const mergedUser: Profile = {
              ...c.other_user,
              ...updated,
              id: c.other_user.id,
              full_name: updated.full_name ?? c.other_user.full_name,
            };
            return { ...c, other_user: mergedUser };
          })
        );
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'statuses' }, () => {
        void loadActiveStatusUsers();
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${authUserId}` },
        (payload) => {
          void loadNotifications(authUserId);
          // Instant WhatsApp-style alert + chime scoped strictly to user's Department & ND
          if (payload.eventType === 'INSERT') {
            const rec = payload.new as Partial<NotificationRecord> & {
              department_id?: string | null;
              programme_level?: string | null;
            };
            const curProf = profileRef.current;
            if (curProf && globalRole !== 'super_admin') {
              const allowCollegeBroadcast =
                rec.entity_type === 'conversation' ||
                rec.notification_type === 'document' ||
                rec.notification_type === 'announcement';
              const visible = isEntityVisibleToUser(
                curProf,
                globalRole,
                { department_id: rec.department_id ?? null, programme_level: rec.programme_level ?? null },
                { allowNullDeptBroadcast: allowCollegeBroadcast }
              );
              if (!visible) return;
            }

            const isCurrentOpenConv =
              rec.entity_type === 'conversation' && rec.entity_id === selectedConvIdRef.current && !document.hidden;

            if (!isCurrentOpenConv) {
              playMessageNotificationSound(true);
            }

            if (
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted' &&
              localStorage.getItem(`zacast_alerts_enabled:${authUserId}`) !== '0' &&
              rec?.title &&
              !isCurrentOpenConv
            ) {
              try {
                const formattedBody = rec.body
                  ? formatMessagePreview(rec.body)
                  : 'New update on ZACAST STUDENT CONNECT';
                new Notification(rec.title, {
                  body: formattedBody,
                  icon: `${import.meta.env.BASE_URL}pwa-192x192.png`,
                  badge: `${import.meta.env.BASE_URL}pwa-192x192.png`,
                });
              } catch {
                // Ignore Notification errors on mobile WebViews
              }
            }
          }
        }
      )
      .subscribe();

    const incomingCallsChannel = supabase
      .channel(`incoming-calls:${authUserId}`)
      .on('broadcast', { event: 'incoming-call' }, ({ payload }) => {
        if (!payload?.callId || !payload?.caller) return;
        setActiveCall((prev) => {
          if (prev && prev.callId === payload.callId) {
            return prev.offerSdp ? prev : { ...prev, offerSdp: payload.offer };
          }
          return {
            callId: payload.callId,
            direction: 'incoming',
            callType: payload.callType || 'voice',
            conversationId: payload.conversationId || null,
            peer: payload.caller as Profile,
            offerSdp: payload.offer,
          };
        });
      })
      .subscribe();

    const incomingCallsDbChannel = supabase
      .channel(`incoming-calls-db:${authUserId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'calls', filter: `callee_id=eq.${authUserId}` },
        async (payload) => {
          const row = payload.new as {
            id?: string;
            caller_id?: string;
            call_type?: CallType;
            call_status?: string;
            conversation_id?: string | null;
          } | null;
          if (!row?.id || !row.caller_id) return;

          if (row.call_status === 'ringing' || row.call_status === 'initiated') {
            let callerProfile =
              allProfilesRef.current.find((p) => p.id === row.caller_id) || null;
            if (!callerProfile) {
              const { data: profData } = await supabase
                .from('profiles')
                .select('*')
                .eq('id', row.caller_id)
                .maybeSingle();
              if (profData) callerProfile = profData as Profile;
            }
            if (!callerProfile) return;
            setActiveCall((prev) => {
              if (prev && prev.callId === row.id) return prev;
              return {
                callId: row.id!,
                direction: 'incoming',
                callType: row.call_type || 'voice',
                conversationId: row.conversation_id || null,
                peer: callerProfile!,
              };
            });
          } else if (
            row.call_status === 'ended' ||
            row.call_status === 'missed' ||
            row.call_status === 'rejected' ||
            row.call_status === 'failed'
          ) {
            setActiveCall((prev) => (prev && prev.callId === row.id ? null : prev));
          }
        }
      )
      .subscribe();

    return () => {
      window.clearInterval(heartbeatTimer);
      if (convDebounceRef.current) window.clearTimeout(convDebounceRef.current);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      void supabase.removeChannel(presenceChannel);
      void supabase.removeChannel(convChannel);
      void supabase.removeChannel(incomingCallsChannel);
      void supabase.removeChannel(incomingCallsDbChannel);
    };
  }, [authUserId, globalRole, isOnline, loadActiveStatusUsers, loadConversations, loadNotifications]);

  // Service worker deep-link listener
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handler = (event: MessageEvent) => {
      if (event.data?.type === 'NOTIFICATION_DEEP_LINK' && typeof event.data.url === 'string') {
        const url = new URL(event.data.url, window.location.origin);
        const chatParam = url.searchParams.get('chat');
        const tabParam = url.searchParams.get('tab') as MainTab | null;
        if (chatParam) {
          setActiveTab('chats');
          setSelectedConvId(chatParam);
        } else if (tabParam) {
          setActiveTab(tabParam);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, []);

  const handleSelectConversation = useCallback((convId: string) => {
    setAiChatOpen(false);
    setSelectedConvId(convId);
    // Clear unread badge immediately in UI when chat is opened
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c))
    );
  }, []);

  const handleOpenDirectChatWithUser = async (target: Profile) => {
    if (!profile) return;
    if (!isProfileInUserScope(profile, target, globalRole)) return;

    const existing = conversations.find(
      (c) => c.conversation_type === 'direct' && c.other_user?.id === target.id
    );
    if (existing) {
      setActiveTab('chats');
      handleSelectConversation(existing.id);
      return;
    }

    const { data: convId, error } = await supabase.rpc('get_or_create_direct_conversation', {
      p_other_user_id: target.id,
    });
    if (error) {
      console.error('Could not open direct chat:', error.message);
      return;
    }
    if (convId) {
      await loadConversations(profile.id);
      setActiveTab('chats');
      handleSelectConversation(convId as string);
    }
  };

  const handleStartCall = async (
    targetUser: Profile,
    callType: CallType,
    conversationId: string | null
  ) => {
    if (!profile) return;
    if (!isProfileInUserScope(profile, targetUser, globalRole)) return;
    const { data, error } = await supabase
      .from('calls')
      .insert({
        conversation_id: conversationId,
        caller_id: profile.id,
        callee_id: targetUser.id,
        call_type: callType,
        call_status: 'ringing',
        ...(profile.department_id && profile.department_id !== 'default-cs'
          ? { department_id: profile.department_id }
          : {}),
        programme_level: normalizeStrictProgrammeLevel(profile.programme_level),
      })
      .select('id')
      .single();

    if (error) {
      console.error('Could not start call:', error.message);
      return;
    }
    if (data) {
      setActiveCall({
        callId: data.id,
        direction: 'outgoing',
        callType,
        conversationId,
        peer: targetUser,
      });
    }
  };

  const handleSignOut = async () => {
    if (authUserId && isOnline) {
      await supabase
        .from('profiles')
        .update({ is_online: false, last_seen_at: new Date().toISOString() })
        .eq('id', authUserId);
    }
    await supabase.auth.signOut();
    clearDepartmentSelection();
    localStorage.removeItem(CACHED_CONVERSATIONS_KEY);
    localStorage.removeItem(CACHED_PROFILE_KEY);
    localStorage.removeItem(CACHED_ROLES_KEY);
    localStorage.removeItem(CACHED_PREFS_KEY);
    localStorage.removeItem(CACHED_ALL_PROFILES_KEY);
    setSelectedConvId(null);
    setConversations([]);
    setProfile(null);
    setRoles(['user']);
    setPreferences(null);
    setAllProfiles([]);
  };

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) || null,
    [conversations, selectedConvId]
  );

  const scopedNotifications = useMemo(() => {
    if (!profile || globalRole === 'super_admin') return notifications;
    return notifications.filter((n) => {
      const rec = n as NotificationRecord & { department_id?: string | null; programme_level?: string | null };
      const allowCollegeBroadcast =
        rec.entity_type === 'conversation' ||
        rec.notification_type === 'document' ||
        rec.notification_type === 'announcement';
      return isEntityVisibleToUser(
        profile,
        globalRole,
        { department_id: rec.department_id ?? null, programme_level: rec.programme_level ?? null },
        { allowNullDeptBroadcast: allowCollegeBroadcast }
      );
    });
  }, [notifications, profile, globalRole]);

  const totalUnreadChats = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unread_count || 0), 0),
    [conversations]
  );
  const totalUnreadNotifications = useMemo(
    () => scopedNotifications.filter((n) => !n.is_read).length,
    [scopedNotifications]
  );

  const hasOfflineCachedSession = Boolean(authUserId || profile);

  const renderCurrentContent = () => {
    if (showSplash) return null;

    if (!isOnline && showOfflineIndicator && !viewCachedOffline && !hasOfflineCachedSession) {
      return (
        <OfflineScreen
          isChecking={isChecking}
          onRetry={() => void recheckConnection()}
          hasCachedSession={false}
          onViewCached={() => setViewCachedOffline(true)}
        />
      );
    }

    if (!authReady && !hasOfflineCachedSession) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F4F6F8] dark:bg-[#0B141A]">
          <div className="w-8 h-8 rounded-full border-2 border-[#087A45] dark:border-[#00A884] border-t-transparent animate-spin" />
        </div>
      );
    }

    if (showInstallGate && !isInstalled && !Capacitor.isNativePlatform() && !authUserId && !profile) {
      return (
        <PWAInstallScreen
          logoUrl={activeBrandLogo}
          onContinue={() => {
            sessionStorage.setItem('zacast_install_gate_seen', '1');
            setShowInstallGate(false);
          }}
        />
      );
    }

    if (!authUserId && !profile) {
      return <AuthScreen onSignedIn={() => void recheckConnection()} />;
    }

    if (profile && profile.account_status !== 'active') {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F4F6F8] dark:bg-[#0B141A] p-6">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="max-w-md w-full rounded-2xl bg-white dark:bg-[#202C33] border border-slate-200 dark:border-[#222D34] p-8 text-center space-y-4"
          >
            <TransparentLogo
              src={activeBrandLogo}
              alt={`${activeBrandTitle} Logo`}
              className="w-16 h-16 mx-auto object-contain"
            />
            <h1 className="text-xl font-bold text-[#0B2348] dark:text-[#E9EDEF]">
              {profile.account_status === 'pending' ? 'Account Pending Approval' : 'Account Suspended'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-[#8696A0]">
              {profile.account_status === 'pending'
                ? 'Your registration is awaiting administrator approval. Once approved, tap Refresh Status.'
                : 'Your account has been suspended by a department administrator.'}
            </p>
            <div className="flex gap-3 justify-center pt-2">
              <button
                type="button"
                onClick={() => authUserId && void loadUserContext(authUserId)}
                className="min-h-[42px] px-4 rounded-xl bg-[#087A45] dark:bg-[#00A884] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" /> Refresh Status
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-[#2A3942] dark:text-[#E9EDEF] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4" /> Sign Out
              </button>
            </div>
          </motion.div>
        </div>
      );
    }

    return null;
  };

  const gateView = renderCurrentContent();
  const isLecturerUser = Boolean(profile?.is_lecturer || globalRole === 'super_admin');

  const navItems: Array<{ id: MainTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'chats', label: 'Chats', icon: MessageSquare, badge: totalUnreadChats },
    { id: 'groups', label: 'Groups', icon: Users },
    { id: 'status', label: 'Status', icon: CircleDot },
    { id: 'calls', label: 'Calls', icon: Phone },
    { id: 'documents', label: 'Docs', icon: FileText },
    ...(isLecturerUser ? [{ id: 'lecturer' as MainTab, label: 'Lecturer', icon: BookOpen }] : []),
  ];

  const hideMobileChrome = activeTab === 'chats' && (Boolean(selectedConversation) || aiChatOpen);

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        {showSplash && (
          <SplashScreen
            key="splash"
            logoUrl={profile ? activeBrandLogo : undefined}
            onComplete={() => setShowSplash(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {!showSplash && (authUserId || profile) && profile && isAppLocked && (
          <AppLockScreen
            key="app-lock"
            profile={profile}
            roleLabel={getRoleDisplayLabel(globalRole, null, profile.is_lecturer)}
            brandLogo={activeBrandLogo}
            brandTitle={activeBrandTitle}
            onUnlocked={() => setIsAppLocked(false)}
            onSignOut={() => void handleSignOut()}
          />
        )}
      </AnimatePresence>

      {!showSplash && gateView ? (
        gateView
      ) : !showSplash ? (
        <div className="h-[100dvh] w-full max-w-full flex flex-col overflow-hidden bg-[#F4F8F5] dark:bg-[#0B141A] text-[#0A2E1A] dark:text-[#E9EDEF]">
          {!isOnline && showOfflineIndicator && (
            <div className="bg-amber-600 dark:bg-[#202C33] dark:border-b dark:border-amber-500/40 text-white dark:text-amber-300 px-4 py-1.5 text-xs font-medium flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">You are offline — Browsing saved chats, groups &amp; docs. Outgoing messages queue automatically.</span>
              </div>
              <button
                type="button"
                onClick={() => void recheckConnection()}
                className="underline font-semibold cursor-pointer shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* Top App Bar (Clean non-clipping, single-line header with transparent dynamic department logo) */}
          <header
            className={`${
              hideMobileChrome ? 'hidden lg:flex' : 'flex'
            } pt-safe items-center justify-between gap-2 px-3 sm:px-4 min-h-14 py-1.5 w-full max-w-full bg-gradient-to-r from-[#007A33] to-[#00843D] dark:from-[#202C33] dark:to-[#202C33] text-white dark:text-[#E9EDEF] shrink-0 border-b border-white/15 dark:border-[#222D34]`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
              <div className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center shrink-0 overflow-hidden">
                <TransparentLogo
                  src={activeBrandLogo}
                  alt="Department Logo"
                  className="w-full h-full object-contain drop-shadow-xs"
                />
              </div>
              <div className="min-w-0 flex-1 overflow-hidden">
                <h1 className="font-display text-[13px] sm:text-[15px] md:text-base font-extrabold tracking-tight leading-tight text-white truncate whitespace-nowrap">
                  {activeBrandTitle}
                </h1>
                {profile && (
                  <span className="text-[10px] font-medium text-emerald-100/95 leading-tight block truncate mt-0.5">
                    {activeDepartment.code || activeDepartment.name} · {profile.programme_level || 'ND 2'}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <div className="hidden md:block">
                <PWAInstallButton compact brandLogo={activeBrandLogo} />
              </div>

              <button
                type="button"
                onClick={() => {
                  setStudentToolsTab('timetable');
                  setStudentToolsOpen(true);
                }}
                aria-label="Student Hub Tools"
                title="Student Hub (Timetable, Deadlines, CGPA, Saved)"
                className="w-8 h-8 sm:w-auto sm:min-h-[34px] sm:px-2.5 rounded-xl bg-white/12 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <CalendarClock className="w-4 h-4 shrink-0" />
                <span className="hidden md:inline">Hub</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('directory');
                  setSelectedConvId(null);
                }}
                aria-label="Students Directory"
                title="Students Directory"
                className={`w-8 h-8 sm:w-auto sm:min-h-[34px] sm:px-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'directory' ? 'bg-[#EAB308] text-[#052E16]' : 'bg-white/12 hover:bg-white/20 text-white'
                }`}
              >
                <GraduationCap className="w-4 h-4 shrink-0" />
                <span className="hidden md:inline">Students</span>
              </button>

              {appLockEnabled && (
                <button
                  type="button"
                  onClick={() => setIsAppLocked(true)}
                  aria-label="Lock app"
                  title="Lock App"
                  className="hidden sm:flex p-2 rounded-full hover:bg-white/10 w-9 h-9 items-center justify-center cursor-pointer transition-transform active:scale-95"
                >
                  <Lock className="w-4 h-4" />
                </button>
              )}

              {isLecturerUser && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('lecturer');
                    setSelectedConvId(null);
                  }}
                  aria-label="Lecturer Hub"
                  className={`hidden md:inline-flex min-h-[34px] px-2.5 rounded-xl text-xs font-semibold items-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'lecturer' ? 'bg-[#EAB308] text-[#052E16]' : 'bg-white/12 hover:bg-white/20 text-white'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Lecturer</span>
                </button>
              )}

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('admin');
                    setSelectedConvId(null);
                  }}
                  aria-label="Admin Dashboard"
                  title="Admin Dashboard"
                  className={`w-8 h-8 sm:w-auto sm:min-h-[34px] sm:px-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    activeTab === 'admin' ? 'bg-[#EAB308] text-[#052E16]' : 'bg-white/12 hover:bg-white/20 text-white'
                  }`}
                >
                  <Shield className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Admin</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveTab('notifications');
                  setSelectedConvId(null);
                }}
                aria-label="Notifications"
                className="relative w-8 h-8 sm:w-9 sm:h-9 rounded-full hover:bg-white/10 flex items-center justify-center cursor-pointer shrink-0"
              >
                <Bell className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
                {totalUnreadNotifications > 0 && (
                  <span className="absolute top-0 right-0 min-w-[15px] h-[15px] px-1 rounded-full bg-[#EAB308] text-[#052E16] text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                    {totalUnreadNotifications}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('profile');
                  setSelectedConvId(null);
                }}
                aria-label="Profile and Settings"
                className="p-0.5 rounded-full hover:ring-2 hover:ring-[#EAB308] cursor-pointer shrink-0"
              >
                <Avatar
                  src={profile?.avatar_url}
                  name={profile?.full_name || 'User'}
                  size="sm"
                  hasActiveStatus={profile ? activeStatusUserIds.has(profile.id) : false}
                />
              </button>
            </div>
          </header>

          {/* Main Content Area */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Desktop Navigation Rail */}
            <aside className="hidden lg:flex flex-col justify-between w-20 bg-white dark:bg-[#111B21] border-r border-slate-200 dark:border-[#222D34] py-3 shrink-0">
              <nav className="flex flex-col items-center gap-1.5 px-2">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`relative w-full py-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#E6F4EC] dark:bg-[#00A884]/15 text-[#087A45] dark:text-[#00A884]'
                          : 'text-slate-600 dark:text-[#8696A0] hover:bg-slate-100 dark:hover:bg-[#202C33]'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                      <span>{item.label}</span>
                      {item.badge && item.badge > 0 ? (
                        <span className="absolute top-1.5 right-2 min-w-[18px] h-4 px-1 rounded-full bg-[#087A45] dark:bg-[#00A884] text-white dark:text-[#111B21] text-[10px] font-bold flex items-center justify-center tabular-nums">
                          {item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setActiveTab('directory')}
                  className={`relative w-full py-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    activeTab === 'directory'
                      ? 'bg-[#E6F4EC] dark:bg-[#00A884]/15 text-[#087A45] dark:text-[#00A884]'
                      : 'text-slate-600 dark:text-[#8696A0] hover:bg-slate-100 dark:hover:bg-[#202C33]'
                  }`}
                >
                  <GraduationCap className="w-5 h-5" />
                  <span>Students</span>
                </button>
              </nav>

              <div className="flex flex-col items-center gap-1.5 px-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className={`w-full py-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    activeTab === 'profile'
                      ? 'bg-[#E6F4EC] dark:bg-[#00A884]/15 text-[#087A45] dark:text-[#00A884]'
                      : 'text-slate-600 dark:text-[#8696A0] hover:bg-slate-100 dark:hover:bg-[#202C33]'
                  }`}
                >
                  <User className="w-5 h-5" />
                  <span>Profile</span>
                </button>
              </div>
            </aside>

            {/* Active View */}
            <main className="flex-1 min-w-0 h-full overflow-hidden">
              {!profile ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-[#8696A0]">
                  Loading profile...
                </div>
              ) : (
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeTab}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="h-full w-full"
                  >
                    {activeTab === 'chats' ? (
                      <div className="h-full flex">
                        <div
                          className={`${
                            selectedConversation || aiChatOpen
                              ? 'hidden lg:block lg:w-96 border-r border-slate-200 dark:border-[#222D34]'
                              : 'w-full lg:w-96 lg:border-r lg:border-slate-200 dark:lg:border-[#222D34]'
                          } h-full shrink-0`}
                        >
                          <ChatsPanel
                            conversations={conversations}
                            selectedConversationId={selectedConvId}
                            currentUser={profile}
                            allProfiles={scopedProfiles}
                            activeStatusUserIds={activeStatusUserIds}
                            onlineUserIds={liveOnlineUserIds}
                            brandLogo={activeBrandLogo}
                            loading={loadingChats}
                            isAIOpen={aiChatOpen && !selectedConversation}
                            onSelectConversation={(conv) => handleSelectConversation(conv.id)}
                            onViewProfile={(peer) => setProfileModalTarget(peer)}
                            onOpenAI={() => {
                              setSelectedConvId(null);
                              setAiChatOpen(true);
                            }}
                            onOpenTools={(tab) => {
                              setStudentToolsTab(tab || 'timetable');
                              setStudentToolsOpen(true);
                            }}
                            onRefresh={() => void loadConversations(profile.id)}
                          />
                        </div>

                        <div
                          className={`${
                            selectedConversation || aiChatOpen ? 'flex-1' : 'hidden lg:flex lg:flex-1'
                          } h-full min-w-0`}
                        >
                          {selectedConversation ? (
                            <ChatRoom
                              conversation={selectedConversation}
                              currentUser={profile}
                              globalRole={globalRole}
                              isOnline={isOnline}
                              onlineUserIds={liveOnlineUserIds}
                              conversations={conversations}
                              activeStatusUserIds={activeStatusUserIds}
                              brandLogo={activeBrandLogo}
                              brandTitle={activeBrandTitle}
                              onBack={() => setSelectedConvId(null)}
                              onStartCall={(peer, callType, convId) => void handleStartCall(peer, callType, convId)}
                              onOpenGroupInfo={(gid) => {
                                setSelectedGroupId(gid);
                                setActiveTab('groups');
                              }}
                              onViewProfile={(peer) => setProfileModalTarget(peer)}
                              onAskAI={(promptText) => {
                                setSelectedConvId(null);
                                setAiPrefillPrompt(promptText);
                                setAiChatOpen(true);
                              }}
                              onRefreshConversations={() => void loadConversations(profile.id)}
                            />
                          ) : aiChatOpen ? (
                            <AIChatPanel
                              currentUser={profile}
                              globalRole={globalRole}
                              conversations={conversations}
                              allProfiles={scopedProfiles}
                              departments={departments}
                              notifications={scopedNotifications}
                              prefillPrompt={aiPrefillPrompt}
                              onConsumePrefill={() => setAiPrefillPrompt(null)}
                              onBack={() => setAiChatOpen(false)}
                              brandTitle={activeBrandTitle}
                              brandLogo={activeBrandLogo}
                              departmentName={activeDepartment.name}
                              onOpenConversationById={(convId) => {
                                setAiChatOpen(false);
                                setActiveTab('chats');
                                handleSelectConversation(convId);
                              }}
                              onNavigateTab={(tab) => {
                                setAiChatOpen(false);
                                setSelectedConvId(null);
                                setActiveTab(tab);
                              }}
                              onOpenTools={(toolsTab) => {
                                setStudentToolsTab(toolsTab || 'timetable');
                                setStudentToolsOpen(true);
                              }}
                              onSetTheme={(next) => setTheme(next)}
                              onRefreshConversations={() => void loadConversations(profile.id)}
                              onProfileUpdated={() => void loadUserContext(profile.id)}
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center bg-[#F4F8F5] dark:bg-[#0B141A] p-8 text-center">
                              <TransparentLogo
                                src={activeBrandLogo}
                                alt={activeBrandTitle}
                                className="w-28 h-28 object-contain opacity-30 mb-4"
                              />
                              <h3 className="font-display text-lg font-extrabold text-[#007A33] dark:text-[#E9EDEF]">
                                {activeBrandTitle}
                              </h3>
                              <p className="mt-1 text-xs text-slate-500 dark:text-[#8696A0] max-w-xs">
                                Select a conversation on the left, ask ZACAST AI, or tap New to message any {activeDepartment.name} ({profile.programme_level || 'ND 2'}) member.
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    ) : activeTab === 'groups' ? (
                      <GroupsPanel
                        currentUser={profile}
                        globalRole={globalRole}
                        allProfiles={scopedProfiles}
                        departments={departments}
                        conversations={conversations}
                        activeStatusUserIds={activeStatusUserIds}
                        initialSelectedGroupId={selectedGroupId}
                        brandLogo={activeBrandLogo}
                        brandTitle={activeBrandTitle}
                        onViewProfile={(peer) => setProfileModalTarget(peer)}
                        onOpenGroupChat={(convId) => {
                          setSelectedGroupId(null);
                          setActiveTab('chats');
                          handleSelectConversation(convId);
                        }}
                        onRefresh={() => void loadConversations(profile.id)}
                      />
                    ) : activeTab === 'status' ? (
                      <StatusPanel
                        currentUser={profile}
                        globalRole={globalRole}
                        allProfiles={scopedProfiles}
                        onStatusesChanged={() => void loadActiveStatusUsers()}
                        onReplySent={() => void loadConversations(profile.id)}
                      />
                    ) : activeTab === 'calls' ? (
                      <CallsPanel
                        currentUser={profile}
                        allProfiles={scopedProfiles}
                        activeStatusUserIds={activeStatusUserIds}
                        onViewProfile={(peer) => setProfileModalTarget(peer)}
                        onStartCall={(peer, type, cid) => void handleStartCall(peer, type, cid)}
                      />
                    ) : activeTab === 'documents' ? (
                      <DocumentsPanel
                        currentUser={profile}
                        globalRole={globalRole}
                        isOnline={isOnline}
                        departments={departments}
                      />
                    ) : activeTab === 'directory' ? (
                      <DirectoryPanel
                        currentUser={profile}
                        globalRole={globalRole}
                        allProfiles={scopedProfiles}
                        activeStatusUserIds={activeStatusUserIds}
                        onMessageStudent={(target) => void handleOpenDirectChatWithUser(target)}
                        onStartCall={(target, type, cid) => void handleStartCall(target, type, cid)}
                        onViewProfile={(target) => setProfileModalTarget(target)}
                      />
                    ) : activeTab === 'notifications' ? (
                      <NotificationsPanel
                        currentUser={profile}
                        notifications={scopedNotifications}
                        onRefresh={() => void loadNotifications(profile.id)}
                        onNavigateEntity={(n) => {
                          if (n.entity_type === 'conversation' && n.entity_id) {
                            setActiveTab('chats');
                            handleSelectConversation(n.entity_id);
                          } else if (n.entity_type === 'document') {
                            setActiveTab('documents');
                          }
                        }}
                      />
                    ) : activeTab === 'profile' ? (
                      <ProfileSettingsPanel
                        currentUser={profile}
                        globalRole={globalRole}
                        preferences={preferences}
                        theme={theme}
                        brandLogo={activeBrandLogo}
                        brandTitle={activeBrandTitle}
                        onToggleTheme={setTheme}
                        onProfileUpdated={() => void loadUserContext(profile.id)}
                        onLockNow={() => setIsAppLocked(true)}
                        onAppLockChanged={() => syncAppLockFlag(profile.id)}
                        onOpenIdCard={() => setStudentIdCardOpen(true)}
                        onOpenTools={() => {
                          setStudentToolsTab('timetable');
                          setStudentToolsOpen(true);
                        }}
                        onSignOut={() => void handleSignOut()}
                      />
                    ) : activeTab === 'lecturer' && isLecturerUser ? (
                      <LecturerHubPanel
                        currentUser={profile}
                        allProfiles={scopedProfiles}
                        onNavigateTab={(tab) => setActiveTab(tab)}
                        onOpenAI={() => {
                          setSelectedConvId(null);
                          setActiveTab('chats');
                          setAiChatOpen(true);
                        }}
                        onMessageStudent={(target) => void handleOpenDirectChatWithUser(target)}
                        onViewProfile={(target) => setProfileModalTarget(target)}
                        onProfileUpdated={() => void loadUserContext(profile.id)}
                      />
                    ) : activeTab === 'admin' && isAdmin ? (
                      <AdminDashboard
                        currentUser={profile}
                        globalRole={globalRole}
                        onRefreshProfiles={() => void loadUserContext(profile.id)}
                      />
                    ) : null}
                  </motion.div>
                </AnimatePresence>
              )}
            </main>
          </div>

          {/* Mobile Bottom Navigation Bar */}
          <nav
            className={`${
              hideMobileChrome ? 'hidden' : 'grid lg:hidden'
            } ${
              navItems.length === 6 ? 'grid-cols-6' : 'grid-cols-5'
            } items-center min-h-14 py-1 bg-white dark:bg-[#202C33] border-t border-slate-200 dark:border-[#222D34] pb-safe shrink-0`}
            aria-label="Main navigation"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setSelectedConvId(null);
                  }}
                  className={`relative h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                    active ? 'text-[#087A45] dark:text-[#00A884]' : 'text-slate-500 dark:text-[#8696A0]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="mobile-nav-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute top-0 inset-x-3 h-[2.5px] rounded-b-full bg-[#087A45] dark:bg-[#00A884]"
                    />
                  )}
                  <Icon className="w-5 h-5" />
                  <span className="truncate max-w-full px-0.5">{item.label}</span>
                  {item.badge && item.badge > 0 ? (
                    <span className="absolute top-1.5 right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#087A45] dark:bg-[#00A884] text-white dark:text-[#111B21] text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Auto PWA Install Banner on Web Links */}
          {authUserId && profile && <AutoPWAInstallPrompt />}

          {/* Peer Profile Modal */}
          {profileModalTarget && profile && (
            <UserProfileModal
              profile={profileModalTarget}
              currentUserId={profile.id}
              hasActiveStatus={activeStatusUserIds.has(profileModalTarget.id)}
              isOnlineOverride={liveOnlineUserIds.has(profileModalTarget.id)}
              isBlocked={blockedUserIds.has(profileModalTarget.id)}
              onClose={() => setProfileModalTarget(null)}
              onMessage={(t) => {
                setProfileModalTarget(null);
                void handleOpenDirectChatWithUser(t);
              }}
              onCall={(t, callType) => {
                setProfileModalTarget(null);
                void handleStartCall(t, callType, null);
              }}
              onBlockChanged={() => void loadBlockedUsers(profile.id)}
            />
          )}

          {/* Active WebRTC Call Overlay */}
          {activeCall && profile && (
            <CallOverlay
              session={activeCall}
              currentUser={profile}
              soundEnabled={preferences?.sound_enabled ?? true}
              vibrationEnabled={preferences?.vibration_enabled ?? true}
              onViewProfile={(peer) => setProfileModalTarget(peer)}
              onCallLogged={() => void loadConversations(profile.id)}
              onClose={() => setActiveCall(null)}
            />
          )}

          {/* First-Login Permissions Request Modal */}
          {profile && (
            <PermissionPromptModal
              open={showPermissionModal}
              onClose={() => {
                localStorage.setItem(`zacast_perms_prompted_v1:${profile.id}`, '1');
                setShowPermissionModal(false);
              }}
              onEnablePush={() => {
                localStorage.setItem(`zacast_alerts_enabled:${profile.id}`, '1');
              }}
            />
          )}

          {/* Student Hub (Timetable, Deadlines, CGPA Calculator, Bookmarks) */}
          {profile && (
            <StudentToolsModal
              open={studentToolsOpen}
              initialTab={studentToolsTab}
              currentUser={profile}
              onClose={() => setStudentToolsOpen(false)}
              onOpenStarredChat={(convId) => {
                if (!convId) return;
                setActiveTab('chats');
                handleSelectConversation(convId);
              }}
              onOpenStudentIdCard={() => setStudentIdCardOpen(true)}
            />
          )}

          {/* Digital Student ID & Offline QR Modal */}
          {profile && (
            <StudentIdCardModal
              open={studentIdCardOpen}
              profile={profile}
              brandLogo={activeBrandLogo}
              brandTitle={`${activeDepartment.code || 'ZACAST'} Digital ID`}
              onClose={() => setStudentIdCardOpen(false)}
            />
          )}
        </div>
      ) : null}
    </MotionConfig>
  );
}
