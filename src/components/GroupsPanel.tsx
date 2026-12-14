import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Camera,
  Check,
  Copy,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  Search,
  Settings,
  Shield,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { getRoleDisplayLabel, supabase } from '../lib/supabase';
import { formatDisplayAdmission } from '../data/nd2StudentsRoster';
import { extractSupabaseErrorMessage, validateGroupForm } from '../lib/validation';
import { compressImageForFastUpload } from '../lib/mediaSpeed';
import type {
  AppRole,
  ConversationSummary,
  GroupInfo,
  GroupMemberRow,
  Profile,
} from '../types/database';
import { Avatar } from './Avatar';

interface GroupsPanelProps {
  currentUser: Profile;
  globalRole: AppRole;
  allProfiles: Profile[];
  conversations: ConversationSummary[];
  initialSelectedGroupId?: string | null;
  activeStatusUserIds?: Set<string>;
  onOpenGroupChat: (conversationId: string) => void;
  onViewProfile?: (profile: Profile) => void;
  onRefresh: () => void;
}

interface JoinRequestRow {
  id: string;
  group_id: string;
  user_id: string;
  request_status: string;
  profile?: Profile;
}

const GROUPS_CACHE_PREFIX = 'zacast_cache_groups_v1_';

export const GroupsPanel: React.FC<GroupsPanelProps> = ({
  currentUser,
  globalRole,
  allProfiles,
  conversations,
  initialSelectedGroupId,
  activeStatusUserIds,
  onOpenGroupChat,
  onViewProfile,
  onRefresh,
}) => {
  const [groups, setGroups] = useState<GroupInfo[]>(() => {
    try {
      const raw = localStorage.getItem(`${GROUPS_CACHE_PREFIX}${currentUser.id}`);
      return raw ? (JSON.parse(raw) as GroupInfo[]) : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(groups.length === 0);
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<GroupInfo | null>(null);
  const [members, setMembers] = useState<GroupMemberRow[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequestRow[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newAnnouncementOnly, setNewAnnouncementOnly] = useState(false);
  const [newApprovalRequired, setNewApprovalRequired] = useState(false);
  const [newIsPrivate, setNewIsPrivate] = useState(false);
  const [addMemberId, setAddMemberId] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [newAvatarFile, setNewAvatarFile] = useState<File | null>(null);
  const [newAvatarPreview, setNewAvatarPreview] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [joiningGroupId, setJoiningGroupId] = useState<string | null>(null);

  const isGlobalAdmin = globalRole === 'super_admin' || globalRole === 'admin';

  const loadGroups = useCallback(async () => {
    setLoading(true);
    try {
      const { data: groupRows, error } = await supabase
        .from('groups')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false });

      if (error) throw error;

      const { data: myMembership } = await supabase
        .from('group_members')
        .select('group_id, group_role')
        .eq('user_id', currentUser.id);

      const roleMap = new Map<string, 'leader' | 'member'>();
      for (const m of myMembership || []) {
        roleMap.set(m.group_id, m.group_role as 'leader' | 'member');
      }

      const enriched = ((groupRows || []) as GroupInfo[])
        .map((g) => ({
          ...g,
          my_group_role: roleMap.get(g.id) ?? null,
        }))
        .filter((g) => {
          if (globalRole === 'super_admin') return true;
          const matchesDept = g.department_id
            ? !currentUser.department_id || g.department_id === currentUser.department_id
            : !currentUser.department || currentUser.department === 'Computer Science';
          const myLevel = currentUser.programme_level || 'ND 2';
          const grpLevel = g.programme_level || 'ND 2';
          const matchesLevel =
            grpLevel === 'All' ||
            myLevel.includes('All') ||
            grpLevel === myLevel;
          return matchesDept && matchesLevel;
        });
      setGroups(enriched);
      try {
        localStorage.setItem(`${GROUPS_CACHE_PREFIX}${currentUser.id}`, JSON.stringify(enriched));
      } catch {
        // Ignore quota errors
      }

      if (initialSelectedGroupId) {
        const match = enriched.find((g) => g.id === initialSelectedGroupId);
        if (match) setSelectedGroup(match);
      }
    } catch (err) {
      if (navigator.onLine) {
        setFeedback(err instanceof Error ? err.message : 'Unable to load groups.');
      }
    } finally {
      setLoading(false);
    }
  }, [currentUser.id, initialSelectedGroupId]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const loadGroupDetails = useCallback(async (group: GroupInfo) => {
    const [{ data: memberData }, { data: reqData }] = await Promise.all([
      supabase
        .from('group_members')
        .select('*, profile:profiles!group_members_user_id_fkey(*)')
        .eq('group_id', group.id)
        .order('group_role', { ascending: true }),
      supabase
        .from('group_join_requests')
        .select('*, profile:profiles!group_join_requests_user_id_fkey(*)')
        .eq('group_id', group.id)
        .eq('request_status', 'pending'),
    ]);
    setMembers((memberData || []) as GroupMemberRow[]);
    setJoinRequests((reqData || []) as JoinRequestRow[]);
  }, []);

  useEffect(() => {
    if (selectedGroup) {
      void loadGroupDetails(selectedGroup);
    }
  }, [selectedGroup, loadGroupDetails]);

  const canManageSelected = Boolean(
    selectedGroup && (isGlobalAdmin || selectedGroup.my_group_role === 'leader')
  );

  const uploadGroupAvatar = async (rawFile: File, groupTag: string): Promise<string> => {
    const file = await compressImageForFastUpload(rawFile);
    const ext = file.name.split('.').pop() || 'jpg';
    const path = `${currentUser.id}/groups/${groupTag}-${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from('avatars')
      .upload(path, file, { upsert: true, cacheControl: '3600' });
    if (upErr) throw upErr;
    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    return data.publicUrl;
  };

  const handleUpdateGroupAvatar = async (group: GroupInfo, rawFile: File) => {
    if (!canManageSelected) return;
    setUploadingAvatar(true);
    setFeedback(null);
    try {
      const publicUrl = await uploadGroupAvatar(rawFile, group.id);
      const { error } = await supabase
        .from('groups')
        .update({ avatar_url: publicUrl })
        .eq('id', group.id);
      if (error) throw error;

      if (group.conversation_id) {
        await supabase
          .from('conversations')
          .update({ avatar_url: publicUrl })
          .eq('id', group.conversation_id);
      }

      setSelectedGroup((prev) => (prev && prev.id === group.id ? { ...prev, avatar_url: publicUrl } : prev));
      setGroups((prev) => prev.map((g) => (g.id === group.id ? { ...g, avatar_url: publicUrl } : g)));
      setFeedback('Group profile picture updated.');
      onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to update group picture.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isGlobalAdmin) return;
    setFeedback(null);

    const formErr = validateGroupForm({ name: newName, description: newDesc });
    if (formErr) {
      setFeedback(formErr);
      return;
    }

    try {
      let avatarUrl: string | null = null;
      if (newAvatarFile) {
        avatarUrl = await uploadGroupAvatar(newAvatarFile, 'new');
      }

      const { data: conv, error: convErr } = await supabase
        .from('conversations')
        .insert({
          conversation_type: 'group',
          title: newName.trim(),
          avatar_url: avatarUrl,
          created_by: currentUser.id,
        })
        .select('id')
        .single();
      if (convErr || !conv) throw convErr || new Error('Failed to create conversation.');

      const payload: Record<string, unknown> = {
        conversation_id: conv.id,
        name: newName.trim(),
        description: newDesc.trim(),
        avatar_url: avatarUrl,
        created_by: currentUser.id,
        is_announcement_group: newAnnouncementOnly,
        join_approval_required: newApprovalRequired,
        is_private: newIsPrivate,
        ...(currentUser.department_id && currentUser.department_id !== 'default-cs'
          ? { department_id: currentUser.department_id }
          : {}),
        programme_level: currentUser.programme_level || 'ND 2',
      };

      let grpRes = await supabase.from('groups').insert(payload).select('*').single();
      // Graceful fallback if migrations 003/005 haven't added optional columns yet
      if (grpRes.error && /is_private|department_id|programme_level/i.test(grpRes.error.message)) {
        const {
          is_private: _ignoredPriv,
          department_id: _ignoredDept,
          programme_level: _ignoredLvl,
          ...legacyPayload
        } = payload;
        grpRes = await supabase.from('groups').insert(legacyPayload).select('*').single();
      }
      if (grpRes.error || !grpRes.data) throw grpRes.error || new Error('Failed to create group.');
      const grp = grpRes.data;

      await Promise.all([
        supabase.from('group_members').insert({
          group_id: grp.id,
          user_id: currentUser.id,
          group_role: 'leader',
          added_by: currentUser.id,
        }),
        supabase.from('conversation_members').insert({
          conversation_id: conv.id,
          user_id: currentUser.id,
          member_role: 'owner',
        }),
      ]);

      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      setNewIsPrivate(false);
      if (newAvatarPreview) URL.revokeObjectURL(newAvatarPreview);
      setNewAvatarFile(null);
      setNewAvatarPreview(null);
      onRefresh();
      await loadGroups();
    } catch (err) {
      setFeedback(extractSupabaseErrorMessage(err, 'Unable to create group.'));
    }
  };

  const handleJoinPublicGroup = async (group: GroupInfo) => {
    setJoiningGroupId(group.id);
    setFeedback(null);
    try {
      const { data, error } = await supabase.rpc('join_public_group', {
        p_group_id: group.id,
      });
      if (error) throw error;
      if (data && !data.ok) {
        setFeedback(data.error || 'Could not join group.');
        return;
      }
      if (data?.status === 'pending_approval') {
        setFeedback('Join request sent to the group leader/admin.');
      } else {
        setFeedback(`Joined ${group.name}!`);
      }
      onRefresh();
      await loadGroups();
      if (data?.conversation_id && data?.status !== 'pending_approval') {
        onOpenGroupChat(data.conversation_id as string);
      }
    } catch (err) {
      setFeedback(extractSupabaseErrorMessage(err, 'Unable to join public group.'));
    } finally {
      setJoiningGroupId(null);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const { data, error } = await supabase.rpc('join_group_by_invite_code', {
      p_code: inviteCodeInput.trim(),
    });
    if (error) {
      setFeedback(error.message);
      return;
    }
    if (!data?.ok) {
      setFeedback(data?.error || 'Invalid invite code.');
      return;
    }
    setJoinOpen(false);
    setInviteCodeInput('');
    if (data.status === 'pending_approval') {
      setFeedback('Join request sent. A Group Leader or Admin will review it.');
    } else {
      setFeedback('Joined group successfully.');
    }
    onRefresh();
    await loadGroups();
  };

  const handleAddMember = async () => {
    if (!selectedGroup || !addMemberId) return;
    await supabase.from('group_members').upsert(
      {
        group_id: selectedGroup.id,
        user_id: addMemberId,
        group_role: 'member',
        added_by: currentUser.id,
      },
      { onConflict: 'group_id,user_id' }
    );
    if (selectedGroup.conversation_id) {
      await supabase.from('conversation_members').upsert(
        {
          conversation_id: selectedGroup.conversation_id,
          user_id: addMemberId,
          member_role: 'member',
        },
        { onConflict: 'conversation_id,user_id' }
      );
    }
    setAddMemberId('');
    await loadGroupDetails(selectedGroup);
    onRefresh();
  };

  const handleToggleLeader = async (member: GroupMemberRow) => {
    if (!selectedGroup || !canManageSelected) return;
    const nextRole = member.group_role === 'leader' ? 'member' : 'leader';
    await supabase.from('group_members').update({ group_role: nextRole }).eq('id', member.id);
    await loadGroupDetails(selectedGroup);
  };

  const handleRemoveMember = async (member: GroupMemberRow) => {
    if (!selectedGroup || !canManageSelected) return;
    await supabase.from('group_members').delete().eq('id', member.id);
    if (selectedGroup.conversation_id) {
      await supabase
        .from('conversation_members')
        .delete()
        .eq('conversation_id', selectedGroup.conversation_id)
        .eq('user_id', member.user_id);
    }
    await loadGroupDetails(selectedGroup);
    onRefresh();
  };

  const handleJoinRequestDecision = async (req: JoinRequestRow, approve: boolean) => {
    if (!selectedGroup || !canManageSelected) return;
    await supabase
      .from('group_join_requests')
      .update({ request_status: approve ? 'approved' : 'rejected', reviewed_by: currentUser.id })
      .eq('id', req.id);
    if (approve) {
      await supabase.from('group_members').upsert({
        group_id: selectedGroup.id,
        user_id: req.user_id,
        group_role: 'member',
        added_by: currentUser.id,
      });
      if (selectedGroup.conversation_id) {
        await supabase.from('conversation_members').upsert({
          conversation_id: selectedGroup.conversation_id,
          user_id: req.user_id,
          member_role: 'member',
        });
      }
    }
    await loadGroupDetails(selectedGroup);
  };

  const handleLeaveGroup = async (group: GroupInfo) => {
    await supabase
      .from('group_members')
      .delete()
      .eq('group_id', group.id)
      .eq('user_id', currentUser.id);
    if (group.conversation_id) {
      await supabase
        .from('conversation_members')
        .delete()
        .eq('conversation_id', group.conversation_id)
        .eq('user_id', currentUser.id);
    }
    setSelectedGroup(null);
    onRefresh();
    await loadGroups();
  };

  const handleCloseGroup = async (group: GroupInfo) => {
    if (!isGlobalAdmin) return;
    await supabase.from('groups').update({ is_active: false }).eq('id', group.id);
    setSelectedGroup(null);
    onRefresh();
    await loadGroups();
  };

  const filteredGroups = groups.filter((g) =>
    g.name.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="flex flex-col lg:flex-row h-full w-full max-w-full overflow-hidden bg-white dark:bg-[#111B21]">
      {/* Left Group List */}
      <div className={`flex flex-col min-w-0 ${selectedGroup ? 'hidden lg:flex lg:w-96 border-r border-slate-200 dark:border-[#222D34]' : 'flex-1'}`}>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-extrabold text-[#007A33] dark:text-white">Groups</h2>
              <p className="text-xs text-slate-500">
                {currentUser.department || 'Department'} · {currentUser.programme_level || 'ND 2'} class &amp; announcement groups
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setJoinOpen(true)}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#0B2348] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#087A45]" />
                <span>Join</span>
              </button>
              {isGlobalAdmin && (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="min-h-[40px] px-3 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create</span>
                </button>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search groups..."
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
            />
          </div>

          {feedback && (
            <div className="text-xs rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-[#087A45] dark:text-emerald-300 px-3 py-2 flex items-center justify-between gap-2">
              <span className="break-words min-w-0">{feedback}</span>
              <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer shrink-0">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto scroll-smooth-touch divide-y divide-slate-100 dark:divide-slate-800">
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading groups...</div>
          ) : filteredGroups.length === 0 ? (
            <div className="p-8 text-center">
              <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">No groups yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Join a group using an invite code from your Group Leader or Admin.
              </p>
            </div>
          ) : (
            filteredGroups.map((g) => {
              const conv = conversations.find((c) => c.id === g.conversation_id);
              const roleText = getRoleDisplayLabel(globalRole, g.my_group_role, currentUser.is_lecturer);
              const isMember = Boolean(g.my_group_role);
              const canEnterChat = isMember || isGlobalAdmin;
              const isPrivate = Boolean(g.is_private);
              return (
                <div
                  key={g.id}
                  className={`p-3.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-[#202C33]/60 transition-colors ${
                    selectedGroup?.id === g.id ? 'bg-[#E6F4EC] dark:bg-[#2A3942]' : ''
                  }`}
                >
                  <Avatar src={g.avatar_url} name={g.name} size="md" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (canEnterChat && g.conversation_id) onOpenGroupChat(g.conversation_id);
                          else setSelectedGroup(g);
                        }}
                        className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate hover:underline text-left cursor-pointer"
                      >
                        {g.name}
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold inline-flex items-center gap-0.5 ${
                            isPrivate
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-emerald-50 text-[#087A45] dark:bg-emerald-950/50 dark:text-emerald-300'
                          }`}
                        >
                          {isPrivate ? <Lock className="w-2.5 h-2.5" /> : <Globe className="w-2.5 h-2.5" />}
                          {isPrivate ? 'Private' : 'Public'}
                        </span>
                        {conv && conv.unread_count > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#087A45] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                            {conv.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {g.my_group_role === 'leader' || isGlobalAdmin ? `${roleText} · ` : ''}
                      {g.is_announcement_group ? 'Announcements only' : g.description || 'Department group'}
                    </p>
                  </div>
                  {!isMember && !isPrivate && !isGlobalAdmin ? (
                    <button
                      type="button"
                      disabled={joiningGroupId === g.id}
                      onClick={() => void handleJoinPublicGroup(g)}
                      className="min-h-[34px] px-3 rounded-lg bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      {joiningGroupId === g.id ? 'Joining...' : 'Join'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSelectedGroup(g)}
                      aria-label={`Manage ${g.name}`}
                      className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-[#2A3942] cursor-pointer shrink-0"
                    >
                      <Settings className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Group Details & Management */}
      {selectedGroup ? (
        <div className="flex-1 min-w-0 overflow-y-auto scroll-smooth-touch p-4 sm:p-6 bg-[#F4F6F8] dark:bg-[#0B141A]">
          <div className="max-w-2xl mx-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSelectedGroup(null)}
                className="text-xs font-semibold text-[#0B2348] dark:text-slate-200 lg:hidden cursor-pointer"
              >
                ← Back to Groups
              </button>
              {selectedGroup.conversation_id && (
                <button
                  type="button"
                  onClick={() => onOpenGroupChat(selectedGroup.conversation_id!)}
                  className="ml-auto px-4 py-2 rounded-xl bg-[#087A45] text-white text-xs font-semibold hover:bg-[#066337] cursor-pointer"
                >
                  Open Group Chat
                </button>
              )}
            </div>

            {feedback && (
              <div className="text-xs rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-[#087A45] dark:text-emerald-300 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <span className="break-words min-w-0">{feedback}</span>
                <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer shrink-0">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Group Header Card */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center">
              <div className="flex justify-center">
                <div className="relative">
                  <Avatar src={selectedGroup.avatar_url} name={selectedGroup.name} size="xl" />
                  {canManageSelected && (
                    <label
                      title="Change group profile picture"
                      className={`absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#087A45] hover:bg-[#066337] text-white flex items-center justify-center shadow-sm cursor-pointer ${
                        uploadingAvatar ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <Camera className="w-4 h-4" />
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUpdateGroupAvatar(selectedGroup, f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
              {canManageSelected && (
                <p className="mt-2 text-[11px] text-slate-400">
                  {uploadingAvatar ? 'Uploading group photo...' : 'Tap camera icon to set group profile picture'}
                </p>
              )}
              <h3 className="mt-2 text-lg font-bold text-[#0B2348] dark:text-white break-words">
                {selectedGroup.name}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {members.length} members ·{' '}
                {selectedGroup.is_announcement_group ? 'Announcement Group' : 'Open Discussion'}
              </p>
              {selectedGroup.description && (
                <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">
                  {selectedGroup.description}
                </p>
              )}

              {selectedGroup.invite_code && (
                <div className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs">
                  <span className="text-slate-500">Invite Code:</span>
                  <span className="font-mono font-semibold text-[#0B2348] dark:text-white">
                    {selectedGroup.invite_code}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(selectedGroup.invite_code || '');
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 1800);
                    }}
                    className="p-1 text-[#087A45] cursor-pointer"
                    aria-label="Copy invite code"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              )}
            </div>

            {/* Group Settings for Leaders & Admins */}
            {canManageSelected && (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <h4 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[#087A45]" /> Group Leadership Settings
                </h4>
                <div className="flex flex-col gap-2.5 text-xs">
                  {isGlobalAdmin && (
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedGroup.is_private)}
                        onChange={async (e) => {
                          const val = e.target.checked;
                          const { error } = await supabase
                            .from('groups')
                            .update({ is_private: val })
                            .eq('id', selectedGroup.id);
                          if (error) {
                            setFeedback(extractSupabaseErrorMessage(error, 'Run migration 003 to enable private group controls.'));
                            return;
                          }
                          setSelectedGroup({ ...selectedGroup, is_private: val });
                          setFeedback(
                            val
                              ? 'Group is now Private — only selected members & Admins can access it.'
                              : 'Group is now Public — any student can discover and join it.'
                          );
                          void loadGroups();
                        }}
                      />
                      <span>Private Group (visible only to selected members &amp; Admins)</span>
                    </label>
                  )}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedGroup.is_announcement_group}
                      onChange={async (e) => {
                        const val = e.target.checked;
                        await supabase
                          .from('groups')
                          .update({ is_announcement_group: val })
                          .eq('id', selectedGroup.id);
                        setSelectedGroup({ ...selectedGroup, is_announcement_group: val });
                        void loadGroups();
                      }}
                    />
                    Announcement-only posting (leaders &amp; admins only)
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedGroup.join_approval_required}
                      onChange={async (e) => {
                        const val = e.target.checked;
                        await supabase
                          .from('groups')
                          .update({ join_approval_required: val })
                          .eq('id', selectedGroup.id);
                        setSelectedGroup({ ...selectedGroup, join_approval_required: val });
                        void loadGroups();
                      }}
                    />
                    Require leader/admin approval to join
                  </label>
                </div>

                {/* Add Member */}
                <div className="flex flex-col sm:flex-row gap-2 min-w-0">
                  <select
                    value={addMemberId}
                    onChange={(e) => setAddMemberId(e.target.value)}
                    className="flex-1 min-w-0 w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  >
                    <option value="">Select student to add...</option>
                    {allProfiles
                      .filter((p) => !members.some((m) => m.user_id === p.id))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.full_name} ({p.admission_number})
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!addMemberId}
                    onClick={() => void handleAddMember()}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B2348] text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              </div>
            )}

            {/* Pending Join Requests */}
            {canManageSelected && joinRequests.length > 0 && (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
                <h4 className="text-sm font-bold text-[#0B2348] dark:text-white">
                  Pending Join Requests ({joinRequests.length})
                </h4>
                {joinRequests.map((req) => (
                  <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 truncate">{req.profile?.full_name || 'Student'}</span>
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleJoinRequestDecision(req, true)}
                        className="px-3 py-1.5 rounded-lg bg-[#087A45] text-white font-semibold cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleJoinRequestDecision(req, false)}
                        className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Members List */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
                <h4 className="text-sm font-bold text-[#0B2348] dark:text-white">
                  Members ({members.length})
                </h4>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {members.map((m) => (
                  <div key={m.id} className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (m.profile && onViewProfile) onViewProfile(m.profile);
                      }}
                      className="flex items-center gap-3 min-w-0 text-left cursor-pointer hover:opacity-85"
                    >
                      <Avatar
                        src={m.profile?.avatar_url}
                        name={m.profile?.full_name || 'Member'}
                        size="sm"
                        hasActiveStatus={Boolean(m.profile?.id && activeStatusUserIds?.has(m.profile.id))}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#0B2348] dark:text-white truncate">
                          {m.profile?.full_name || 'Student'}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono truncate">
                          {formatDisplayAdmission(m.profile?.admission_number)} ·{' '}
                          <span className={m.group_role === 'leader' ? 'text-[#087A45] font-semibold' : ''}>
                            {m.group_role === 'leader' ? 'Group Leader' : 'Member'}
                          </span>
                        </p>
                      </div>
                    </button>
                    {canManageSelected && m.user_id !== currentUser.id && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleLeader(m)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {m.group_role === 'leader' ? 'Revoke Leader' : 'Make Leader'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(m)}
                          aria-label="Remove member"
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <UserMinus className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Leave / Delete Group */}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void handleLeaveGroup(selectedGroup)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-red-600 inline-flex items-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" /> Leave Group
              </button>
              {isGlobalAdmin && (
                <button
                  type="button"
                  onClick={() => void handleCloseGroup(selectedGroup)}
                  className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" /> Close Group
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="hidden lg:flex flex-1 flex-col items-center justify-center bg-[#F4F6F8] dark:bg-[#0B111A] p-8 text-center">
          <img src={`${import.meta.env.BASE_URL}zacast-logo.png`} alt="ZACAST Logo" className="w-24 h-24 object-contain opacity-40 mb-4" />
          <p className="text-sm font-semibold text-[#0B2348] dark:text-slate-200">
            Select a group to inspect members, leadership, and settings
          </p>
        </div>
      )}

      {/* Create Group Modal (Admins Only) */}
      <AnimatePresence>
        {createOpen && (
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
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handleCreateGroup}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto scroll-smooth-touch"
            >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0B2348] dark:text-white">Create Department Group</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col items-center gap-1.5">
              <div className="relative">
                <Avatar src={newAvatarPreview} name={newName || 'Group'} size="lg" />
                <label
                  title="Choose group profile picture"
                  className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#087A45] text-white flex items-center justify-center shadow-sm cursor-pointer hover:bg-[#066337]"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      if (newAvatarPreview) URL.revokeObjectURL(newAvatarPreview);
                      setNewAvatarFile(f);
                      setNewAvatarPreview(f ? URL.createObjectURL(f) : null);
                    }}
                  />
                </label>
              </div>
              <span className="text-[11px] text-slate-500">Group profile picture (optional)</span>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Group Name *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Computer Science ND2"
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Description</label>
              <textarea
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Official class group for ND 2 Computer Science"
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={newIsPrivate}
                onChange={(e) => setNewIsPrivate(e.target.checked)}
              />
              <span>Private Group (only selected users &amp; Admin — unchecked means Public)</span>
            </label>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={newAnnouncementOnly}
                onChange={(e) => setNewAnnouncementOnly(e.target.checked)}
              />
              Announcement-only (only Group Leaders &amp; Admins can post)
            </label>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={newApprovalRequired}
                onChange={(e) => setNewApprovalRequired(e.target.checked)}
              />
              Require approval when joining
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-[#087A45] text-white text-xs font-semibold cursor-pointer"
              >
                Create Group
              </button>
            </div>
              </motion.form>
            </motion.div>
          )}
        </AnimatePresence>

      {/* Join by Invite Code Modal */}
      <AnimatePresence>
        {joinOpen && (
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
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handleJoinByCode}
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl space-y-4"
            >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0B2348] dark:text-white">Join Group</h3>
              <button type="button" onClick={() => setJoinOpen(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={inviteCodeInput}
              onChange={(e) => setInviteCodeInput(e.target.value)}
              placeholder="Paste group invite code..."
              className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono"
            />
            <button
              type="submit"
              className="w-full min-h-[44px] rounded-xl bg-[#087A45] text-white text-sm font-semibold cursor-pointer"
            >
              Join Group
            </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
