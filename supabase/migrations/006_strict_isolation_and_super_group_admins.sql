-- ============================================================
-- ZACAST STUDENT CONNECT - Migration 006:
-- 1. Total Department & ND Level (ND 1 vs ND 2) Isolation Across All Tables & RPCs
-- 2. Strict ND Separation for Lecturers (ND 1 Lecturers vs ND 2 Lecturers, no 'All' bypass)
-- 3. Super Admin Combined Groups (ND 1 & ND 2) + Auto-Enrollment + Group Admin Assignment
-- ============================================================

begin;

-- 1. Add optional scope columns to calls and reports & backfill safely
alter table public.calls
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text;

alter table public.reports
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text;

do $$
declare
  cs_dept_id uuid;
begin
  select id into cs_dept_id from public.departments where name = 'Computer Science' limit 1;

  -- Backfill missing department_id on profiles & normalize legacy 'All' / 'Lecturer · ...' levels to 'ND 2'
  if cs_dept_id is not null then
    update public.profiles set department_id = cs_dept_id where department_id is null;
    update public.lecturer_invites set department_id = cs_dept_id where department_id is null;
    update public.statuses set department_id = cs_dept_id where department_id is null;
    update public.notifications set department_id = cs_dept_id where department_id is null;
  end if;

  update public.profiles
  set programme_level = 'ND 2'
  where coalesce(trim(programme_level), '') = ''
     or programme_level ilike 'All%'
     or programme_level ilike 'Lecturer%';

  update public.lecturer_invites
  set programme_level = 'ND 2'
  where coalesce(trim(programme_level), '') = ''
     or programme_level ilike 'All%';

  update public.calls c
  set
    department_id = coalesce(c.department_id, p.department_id),
    programme_level = coalesce(nullif(c.programme_level, ''), p.programme_level, 'ND 2')
  from public.profiles p
  where c.caller_id = p.id
    and (c.department_id is null or c.programme_level is null);

  update public.reports r
  set
    department_id = coalesce(r.department_id, p.department_id),
    programme_level = coalesce(nullif(r.programme_level, ''), p.programme_level, 'ND 2')
  from public.profiles p
  where r.reporter_id = p.id
    and (r.department_id is null or r.programme_level is null);
end $$;

-- 2. Strict Scope & Role Helpers (ZERO 'All'-lecturer bypasses, ZERO null dept bypasses)
create or replace function public.matches_scope(target_dept uuid, target_level text, uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin(uid)
    or exists (
      select 1
      from public.profiles p
      where p.id = uid
        and (target_dept is null or p.department_id = target_dept)
        and (
          coalesce(nullif(trim(target_level), ''), 'ND 2') = 'All'
          or p.programme_level = coalesce(nullif(trim(target_level), ''), 'ND 2')
        )
    );
$$;

create or replace function public.is_exact_scoped_admin(target_dept uuid, target_level text, uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin(uid)
    or (
      public.is_admin(uid)
      and target_dept is not null
      and coalesce(nullif(trim(target_level), ''), 'ND 2') <> 'All'
      and exists (
        select 1
        from public.profiles p
        where p.id = uid
          and p.department_id = target_dept
          and p.programme_level = coalesce(nullif(trim(target_level), ''), 'ND 2')
      )
    );
$$;

create or replace function public.is_group_leader(gid uuid, uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin(uid)
    or exists (
      select 1
      from public.group_members gm
      where gm.group_id = gid
        and gm.user_id = uid
        and gm.group_role = 'leader'
    )
    or exists (
      select 1
      from public.groups g
      where g.id = gid
        and public.is_exact_scoped_admin(g.department_id, g.programme_level, uid)
    );
$$;

create or replace function public.can_access_conversation(cid uuid, uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin(uid)
    or public.is_conversation_member(cid, uid)
    or exists (
      select 1
      from public.conversations c
      where c.id = cid
        and public.is_exact_scoped_admin(c.department_id, c.programme_level, uid)
    )
    or exists (
      select 1
      from public.groups g
      where g.conversation_id = cid
        and public.is_group_leader(g.id, uid)
    );
$$;

grant execute on function public.matches_scope(uuid, text, uuid) to authenticated;
grant execute on function public.is_exact_scoped_admin(uuid, text, uuid) to authenticated;
grant execute on function public.is_group_leader(uuid, uuid) to authenticated;
grant execute on function public.can_access_conversation(uuid, uuid) to authenticated;

-- 3. Strict Scoped RLS Policies Across All Core Tables
-- Profiles updates: scoped admins only update users in their exact Dept & ND level
drop policy if exists "profile_update_self_or_admin" on public.profiles;
create policy "profile_update_self_or_admin" on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.is_exact_scoped_admin(department_id, programme_level, auth.uid()))
  with check (id = auth.uid() or public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

-- Conversations
drop policy if exists "conversation_member_read" on public.conversations;
create policy "conversation_member_read" on public.conversations
  for select to authenticated
  using (public.can_access_conversation(id, auth.uid()));

drop policy if exists "conversation_create_self" on public.conversations;
create policy "conversation_create_self" on public.conversations
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and (
      public.is_super_admin(auth.uid())
      or (
        department_id is not distinct from public.user_department_id(auth.uid())
        and coalesce(nullif(trim(programme_level), ''), public.user_programme_level(auth.uid())) = public.user_programme_level(auth.uid())
      )
    )
  );

drop policy if exists "conversation_update_creator_admin" on public.conversations;
create policy "conversation_update_creator_admin" on public.conversations
  for update to authenticated
  using (
    created_by = auth.uid()
    or public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = id and public.is_group_leader(g.id, auth.uid()))
  )
  with check (
    created_by = auth.uid()
    or public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = id and public.is_group_leader(g.id, auth.uid()))
  );

-- Conversation Members
drop policy if exists "conversation_members_read" on public.conversation_members;
create policy "conversation_members_read" on public.conversation_members
  for select to authenticated
  using (public.can_access_conversation(conversation_id, auth.uid()));

drop policy if exists "conversation_members_add" on public.conversation_members;
create policy "conversation_members_add" on public.conversation_members
  for insert to authenticated
  with check (
    public.is_super_admin(auth.uid())
    or user_id = auth.uid()
    or exists (
      select 1 from public.groups g
      where g.conversation_id = conversation_id
        and public.is_group_leader(g.id, auth.uid())
    )
    or exists (
      select 1 from public.conversations c
      where c.id = conversation_id
        and c.created_by = auth.uid()
        and public.is_exact_scoped_admin(c.department_id, c.programme_level, auth.uid())
    )
  );

drop policy if exists "conversation_members_update" on public.conversation_members;
create policy "conversation_members_update" on public.conversation_members
  for update to authenticated
  using (
    user_id = auth.uid()
    or public.is_super_admin(auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = conversation_id and public.is_group_leader(g.id, auth.uid()))
  )
  with check (
    user_id = auth.uid()
    or public.is_super_admin(auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = conversation_id and public.is_group_leader(g.id, auth.uid()))
  );

drop policy if exists "conversation_members_remove" on public.conversation_members;
create policy "conversation_members_remove" on public.conversation_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    or public.is_super_admin(auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = conversation_id and public.is_group_leader(g.id, auth.uid()))
  );

-- Groups, Group Members & Invites
drop policy if exists "groups_read_members" on public.groups;
create policy "groups_read_members" on public.groups
  for select to authenticated
  using (
    public.is_super_admin(auth.uid())
    or public.is_group_member(id)
    or (
      is_active = true
      and is_private = false
      and public.matches_scope(department_id, programme_level, auth.uid())
    )
    or public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
  );

drop policy if exists "groups_create_admin" on public.groups;
create policy "groups_create_admin" on public.groups
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and (
      public.is_super_admin(auth.uid())
      or public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
    )
  );

drop policy if exists "groups_update_admin_leader" on public.groups;
create policy "groups_update_admin_leader" on public.groups
  for update to authenticated
  using (public.is_group_leader(id, auth.uid()))
  with check (public.is_group_leader(id, auth.uid()));

drop policy if exists "groups_delete_admin" on public.groups;
create policy "groups_delete_admin" on public.groups
  for delete to authenticated
  using (public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

drop policy if exists "group_members_read" on public.group_members;
create policy "group_members_read" on public.group_members
  for select to authenticated
  using (
    public.is_super_admin(auth.uid())
    or public.is_group_member(group_id)
    or exists (
      select 1 from public.groups g
      where g.id = group_id
        and public.is_exact_scoped_admin(g.department_id, g.programme_level, auth.uid())
    )
  );

drop policy if exists "group_members_manage_leader" on public.group_members;
create policy "group_members_manage_leader" on public.group_members
  for all to authenticated
  using (public.is_group_leader(group_id, auth.uid()))
  with check (public.is_group_leader(group_id, auth.uid()));

drop policy if exists "group_invites_read_members" on public.group_invites;
create policy "group_invites_read_members" on public.group_invites
  for select to authenticated
  using (public.is_group_member(group_id) or public.is_group_leader(group_id, auth.uid()));

drop policy if exists "group_invites_manage_leaders" on public.group_invites;
create policy "group_invites_manage_leaders" on public.group_invites
  for all to authenticated
  using (public.is_group_leader(group_id, auth.uid()))
  with check (public.is_group_leader(group_id, auth.uid()));

-- Messages, Attachments & Reactions
drop policy if exists "messages_read_members" on public.messages;
create policy "messages_read_members" on public.messages
  for select to authenticated
  using (public.can_access_conversation(conversation_id, auth.uid()));

drop policy if exists "messages_send_member" on public.messages;
create policy "messages_send_member" on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (
      public.is_conversation_member(conversation_id)
      or public.is_super_admin(auth.uid())
      or exists (
        select 1 from public.groups g
        where g.conversation_id = conversation_id
          and public.is_group_leader(g.id, auth.uid())
      )
    )
  );

drop policy if exists "messages_update_sender_admin" on public.messages;
create policy "messages_update_sender_admin" on public.messages
  for update to authenticated
  using (
    sender_id = auth.uid()
    or public.is_super_admin(auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = conversation_id and public.is_group_leader(g.id, auth.uid()))
    or exists (select 1 from public.conversations c where c.id = conversation_id and public.is_exact_scoped_admin(c.department_id, c.programme_level, auth.uid()))
  )
  with check (
    sender_id = auth.uid()
    or public.is_super_admin(auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = conversation_id and public.is_group_leader(g.id, auth.uid()))
    or exists (select 1 from public.conversations c where c.id = conversation_id and public.is_exact_scoped_admin(c.department_id, c.programme_level, auth.uid()))
  );

drop policy if exists "messages_delete_sender_admin" on public.messages;
create policy "messages_delete_sender_admin" on public.messages
  for delete to authenticated
  using (
    sender_id = auth.uid()
    or public.is_super_admin(auth.uid())
    or exists (select 1 from public.groups g where g.conversation_id = conversation_id and public.is_group_leader(g.id, auth.uid()))
    or exists (select 1 from public.conversations c where c.id = conversation_id and public.is_exact_scoped_admin(c.department_id, c.programme_level, auth.uid()))
  );

drop policy if exists "attachments_read_members" on public.message_attachments;
create policy "attachments_read_members" on public.message_attachments
  for select to authenticated
  using (
    exists (
      select 1 from public.messages m
      where m.id = message_id and public.can_access_conversation(m.conversation_id, auth.uid())
    )
  );

drop policy if exists "reactions_read_members" on public.message_reactions;
create policy "reactions_read_members" on public.message_reactions
  for select to authenticated
  using (
    exists (
      select 1 from public.messages m
      where m.id = message_id and public.can_access_conversation(m.conversation_id, auth.uid())
    )
  );

-- Documents
drop policy if exists "documents_read_published" on public.documents;
create policy "documents_read_published" on public.documents
  for select to authenticated
  using (
    public.is_super_admin(auth.uid())
    or (is_published = true and public.matches_scope(department_id, programme_level, auth.uid()))
    or public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
  );

drop policy if exists "documents_admin_insert" on public.documents;
create policy "documents_admin_insert" on public.documents
  for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and (
      public.is_super_admin(auth.uid())
      or public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
    )
  );

drop policy if exists "documents_admin_update" on public.documents;
create policy "documents_admin_update" on public.documents
  for update to authenticated
  using (public.is_exact_scoped_admin(department_id, programme_level, auth.uid()))
  with check (public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

drop policy if exists "documents_admin_delete" on public.documents;
create policy "documents_admin_delete" on public.documents
  for delete to authenticated
  using (public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

-- Statuses
drop policy if exists "statuses_read_visible" on public.statuses;
create policy "statuses_read_visible" on public.statuses
  for select to authenticated
  using (
    expires_at > now()
    and not public.is_blocked_between(auth.uid(), statuses.user_id)
    and (
      user_id = auth.uid()
      or public.is_super_admin(auth.uid())
      or (
        public.matches_scope(department_id, programme_level, auth.uid())
        and (
          public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
          or privacy = 'everyone'
          or (privacy = 'contacts' and public.has_direct_chat_with(auth.uid(), statuses.user_id))
          or (privacy = 'selected' and public.is_status_allowed_viewer(statuses.id, auth.uid()))
        )
      )
    )
  );

drop policy if exists "statuses_insert_own" on public.statuses;
create policy "statuses_insert_own" on public.statuses
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and (
      public.is_super_admin(auth.uid())
      or (
        department_id is not distinct from public.user_department_id(auth.uid())
        and coalesce(nullif(trim(programme_level), ''), public.user_programme_level(auth.uid())) = public.user_programme_level(auth.uid())
      )
    )
  );

drop policy if exists "statuses_update_own" on public.statuses;
create policy "statuses_update_own" on public.statuses
  for update to authenticated
  using (user_id = auth.uid() or public.is_exact_scoped_admin(department_id, programme_level, auth.uid()))
  with check (user_id = auth.uid() or public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

drop policy if exists "statuses_delete_own" on public.statuses;
create policy "statuses_delete_own" on public.statuses
  for delete to authenticated
  using (user_id = auth.uid() or public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

drop policy if exists "status_reactions_read_related" on public.status_reactions;
create policy "status_reactions_read_related" on public.status_reactions
  for select to authenticated
  using (
    exists (
      select 1 from public.statuses s
      where s.id = status_id
        and s.expires_at > now()
        and (s.user_id = auth.uid() or public.is_super_admin(auth.uid()) or public.matches_scope(s.department_id, s.programme_level, auth.uid()))
    )
  );

-- Notifications
drop policy if exists "notifications_read_own" on public.notifications;
create policy "notifications_read_own" on public.notifications
  for select to authenticated
  using (recipient_id = auth.uid() or public.is_super_admin(auth.uid()));

drop policy if exists "notifications_admin_insert" on public.notifications;
create policy "notifications_admin_insert" on public.notifications
  for insert to authenticated
  with check (
    public.is_super_admin(auth.uid())
    or public.is_exact_scoped_admin(department_id, programme_level, auth.uid())
    or (
      actor_id = auth.uid()
      and entity_type = 'conversation'
      and entity_id is not null
      and public.is_conversation_member(entity_id, auth.uid())
      and public.is_conversation_member(entity_id, recipient_id)
    )
  );

-- Calls & Reports
drop policy if exists "calls_read_participants" on public.calls;
create policy "calls_read_participants" on public.calls
  for select to authenticated
  using (caller_id = auth.uid() or callee_id = auth.uid() or public.is_super_admin(auth.uid()));

drop policy if exists "calls_start_self" on public.calls;
create policy "calls_start_self" on public.calls
  for insert to authenticated
  with check (
    caller_id = auth.uid()
    and (
      public.is_super_admin(auth.uid())
      or callee_id is null
      or exists (
        select 1
        from public.profiles p1
        join public.profiles p2 on p2.id = callee_id
        where p1.id = auth.uid()
          and (
            public.is_super_admin(p2.id)
            or (p1.department_id = p2.department_id and p1.programme_level = p2.programme_level)
          )
      )
    )
  );

drop policy if exists "reports_read_reporter_admin" on public.reports;
create policy "reports_read_reporter_admin" on public.reports
  for select to authenticated
  using (reporter_id = auth.uid() or public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

drop policy if exists "reports_admin_update" on public.reports;
create policy "reports_admin_update" on public.reports
  for update to authenticated
  using (public.is_exact_scoped_admin(department_id, programme_level, auth.uid()))
  with check (public.is_exact_scoped_admin(department_id, programme_level, auth.uid()));

-- 4. Strictly Scoped Direct Chat, Group Joining & Announcement Posting Enforcement
create or replace function public.get_or_create_direct_conversation(p_other_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  me_prof record;
  other_prof record;
  existing_cid uuid;
  new_cid uuid;
begin
  if me is null then
    raise exception 'Authentication required';
  end if;
  if p_other_user_id is null or p_other_user_id = me then
    raise exception 'Invalid target user';
  end if;

  if exists (
    select 1 from public.blocked_users
    where (blocker_id = me and blocked_id = p_other_user_id)
       or (blocker_id = p_other_user_id and blocked_id = me)
  ) then
    raise exception 'Cannot start conversation with a blocked user';
  end if;

  select id, department_id, programme_level into me_prof from public.profiles where id = me limit 1;
  if not found then
    raise exception 'Your profile is not ready yet. Please refresh and try again.';
  end if;

  select id, department_id, programme_level into other_prof from public.profiles where id = p_other_user_id limit 1;
  if not found then
    raise exception 'Target user not found';
  end if;

  if not public.is_super_admin(me) and not public.is_super_admin(p_other_user_id) then
    if me_prof.department_id is distinct from other_prof.department_id
       or coalesce(me_prof.programme_level, 'ND 2') <> coalesce(other_prof.programme_level, 'ND 2') then
      raise exception 'Access restricted: Direct chats are strictly separated by Department and ND level.';
    end if;
  end if;

  select c.id into existing_cid
  from public.conversations c
  join public.conversation_members m1 on m1.conversation_id = c.id and m1.user_id = me
  join public.conversation_members m2 on m2.conversation_id = c.id and m2.user_id = p_other_user_id
  where c.conversation_type = 'direct'
  limit 1;

  if existing_cid is not null then
    return existing_cid;
  end if;

  insert into public.conversations (conversation_type, created_by, department_id, programme_level)
  values (
    'direct',
    me,
    coalesce(other_prof.department_id, me_prof.department_id),
    coalesce(other_prof.programme_level, me_prof.programme_level, 'ND 2')
  )
  returning id into new_cid;

  insert into public.conversation_members (conversation_id, user_id, member_role)
  values
    (new_cid, me, 'owner'),
    (new_cid, p_other_user_id, 'member')
  on conflict do nothing;

  return new_cid;
end $$;

grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;

create or replace function public.join_public_group(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  g record;
begin
  if me is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required');
  end if;

  select * into g from public.groups
  where id = p_group_id and is_active = true and coalesce(is_private, false) = false
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'This group is private or unavailable.');
  end if;

  if not public.matches_scope(g.department_id, g.programme_level, me) then
    return jsonb_build_object('ok', false, 'error', 'Access restricted: This group belongs to a different Department or ND level.');
  end if;

  if public.is_group_member(g.id, me) then
    return jsonb_build_object('ok', true, 'group_id', g.id, 'conversation_id', g.conversation_id, 'status', 'already_member');
  end if;

  if g.join_approval_required then
    insert into public.group_join_requests (group_id, user_id, request_status)
    values (g.id, me, 'pending')
    on conflict (group_id, user_id) do update set request_status = 'pending';
    return jsonb_build_object('ok', true, 'group_id', g.id, 'status', 'pending_approval');
  end if;

  insert into public.group_members (group_id, user_id, group_role)
  values (g.id, me, 'member')
  on conflict do nothing;

  if g.conversation_id is not null then
    insert into public.conversation_members (conversation_id, user_id, member_role)
    values (g.conversation_id, me, 'member')
    on conflict do nothing;
  end if;

  return jsonb_build_object('ok', true, 'group_id', g.id, 'conversation_id', g.conversation_id, 'status', 'joined');
end $$;

grant execute on function public.join_public_group(uuid) to authenticated;

create or replace function public.join_group_by_invite_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  g record;
  group_found boolean := false;
  used_invite_id uuid := null;
  inv_group_id uuid := null;
  clean_code text := trim(coalesce(p_code, ''));
begin
  if me is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required');
  end if;

  select * into g from public.groups where invite_code = clean_code and is_active = true limit 1;
  group_found := found;

  if not group_found then
    select gi.id, gi.group_id into used_invite_id, inv_group_id
    from public.group_invites gi
    where gi.invite_code = clean_code and gi.is_active = true
      and (gi.expires_at is null or gi.expires_at > now())
      and (gi.max_uses is null or gi.use_count < gi.max_uses)
    limit 1;
    if found and inv_group_id is not null then
      select * into g from public.groups where id = inv_group_id and is_active = true limit 1;
      group_found := found;
    else
      used_invite_id := null;
    end if;
  end if;

  if not group_found then
    return jsonb_build_object('ok', false, 'error', 'Invalid or expired group invite code.');
  end if;

  if not public.matches_scope(g.department_id, g.programme_level, me) then
    return jsonb_build_object('ok', false, 'error', 'Access restricted: This invite belongs to a different Department or ND level.');
  end if;

  if public.is_group_member(g.id, me) then
    return jsonb_build_object('ok', true, 'group_id', g.id, 'conversation_id', g.conversation_id, 'status', 'already_member');
  end if;

  if g.join_approval_required then
    insert into public.group_join_requests (group_id, user_id, request_status)
    values (g.id, me, 'pending')
    on conflict (group_id, user_id) do update set request_status = 'pending';
    return jsonb_build_object('ok', true, 'group_id', g.id, 'status', 'pending_approval');
  end if;

  insert into public.group_members (group_id, user_id, group_role)
  values (g.id, me, 'member')
  on conflict do nothing;

  if g.conversation_id is not null then
    insert into public.conversation_members (conversation_id, user_id, member_role)
    values (g.conversation_id, me, 'member')
    on conflict do nothing;
  end if;

  if used_invite_id is not null then
    update public.group_invites set use_count = use_count + 1 where id = used_invite_id;
  end if;

  return jsonb_build_object('ok', true, 'group_id', g.id, 'conversation_id', g.conversation_id, 'status', 'joined');
end $$;

grant execute on function public.join_group_by_invite_code(text) to authenticated;

create or replace function public.enforce_group_announcement_posting()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_group_id uuid := null;
  v_is_announcement boolean := false;
  is_conv_mod boolean := false;
begin
  select g.id, coalesce(g.is_announcement_group, false)
  into v_group_id, v_is_announcement
  from public.groups g
  where g.conversation_id = new.conversation_id
  limit 1;

  if not found then
    return new;
  end if;

  if v_group_id is not null and v_is_announcement = true then
    select exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = new.conversation_id
        and cm.user_id = new.sender_id
        and cm.member_role in ('owner', 'moderator')
    ) into is_conv_mod;

    if not public.is_group_leader(v_group_id, new.sender_id) and not is_conv_mod then
      raise exception 'Only Group Admins, Super Admin, and scoped Admins can post in this announcement group.';
    end if;
  end if;
  return new;
end $$;

-- 5. Strict Group/Direct & Document Notification Triggers (Zero cross-ND / cross-dept leaks)
create or replace function public.on_message_inserted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  conv_type text;
  conv_title text;
  conv_dept uuid;
  conv_level text;
  grp_dept uuid;
  grp_level text;
  grp_found boolean := false;
  sender_name text;
  sender_dept uuid;
  sender_level text;
  member_rec record;
  notif_type text;
  notif_title text;
  notif_body text;
  eff_dept uuid;
  eff_level text;
begin
  update public.conversations
  set last_message_id = new.id,
      last_message_at = new.created_at,
      updated_at = now()
  where id = new.conversation_id;

  select conversation_type, title, department_id, programme_level
  into conv_type, conv_title, conv_dept, conv_level
  from public.conversations where id = new.conversation_id;

  if conv_type = 'group' then
    select true, g.department_id, g.programme_level
    into grp_found, grp_dept, grp_level
    from public.groups g
    where g.conversation_id = new.conversation_id
    limit 1;
  end if;

  select full_name, department_id, programme_level
  into sender_name, sender_dept, sender_level
  from public.profiles where id = new.sender_id;

  if grp_found then
    eff_dept := grp_dept; -- intentionally keeps NULL when college-wide Super Admin group
    eff_level := coalesce(nullif(grp_level, ''), 'ND 2');
  else
    eff_dept := coalesce(conv_dept, sender_dept);
    eff_level := coalesce(nullif(conv_level, ''), nullif(sender_level, ''), 'ND 2');
  end if;

  notif_type := case
    when new.reply_to_message_id is not null then 'reply'
    when conv_type = 'group' then 'group_message'
    else 'message'
  end;

  notif_title := case
    when conv_type = 'group' then coalesce(conv_title, 'Group Chat')
    else coalesce(sender_name, 'New Message')
  end;

  notif_body := case
    when conv_type = 'group' then coalesce(sender_name, 'Someone') || ': ' || coalesce(nullif(new.body, ''), '[' || new.message_type || ']')
    else coalesce(nullif(new.body, ''), '[' || new.message_type || ']')
  end;

  for member_rec in
    select cm.user_id
    from public.conversation_members cm
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.sender_id
      and (cm.muted_until is null or cm.muted_until < now())
      and not exists (
        select 1 from public.blocked_users b
        where (b.blocker_id = cm.user_id and b.blocked_id = new.sender_id)
           or (b.blocker_id = new.sender_id and b.blocked_id = cm.user_id)
      )
  loop
    insert into public.notifications (
      recipient_id, actor_id, notification_type, title, body, entity_type, entity_id, department_id, programme_level
    )
    values (
      member_rec.user_id,
      new.sender_id,
      notif_type,
      notif_title,
      left(notif_body, 180),
      'conversation',
      new.conversation_id,
      eff_dept,
      eff_level
    );
  end loop;

  return new;
end $$;

create or replace function public.on_document_published()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_published = true and (tg_op = 'INSERT' or coalesce(old.is_published, false) = false) then
    insert into public.notifications (
      recipient_id, actor_id, notification_type, title, body, entity_type, entity_id, department_id, programme_level
    )
    select
      p.id,
      new.uploaded_by,
      'document',
      'New ' || coalesce(nullif(new.programme_level, ''), 'Department') || ' Document',
      new.title,
      'document',
      new.id,
      new.department_id,
      coalesce(nullif(new.programme_level, ''), 'ND 2')
    from public.profiles p
    where p.account_status = 'active'
      and p.id <> coalesce(new.uploaded_by, '00000000-0000-0000-0000-000000000000'::uuid)
      and (
        public.is_super_admin(p.id)
        or (
          (new.department_id is null or p.department_id = new.department_id)
          and (
            coalesce(nullif(new.programme_level, ''), 'ND 2') = 'All'
            or p.programme_level = coalesce(nullif(new.programme_level, ''), 'ND 2')
          )
        )
      );
  end if;
  return new;
end $$;

-- 6. Strict Pending Student Messages (Enforce Dept + ND isolation)
create or replace function public.send_pending_student_message(
  p_department_id uuid,
  p_programme_level text,
  p_target_name text,
  p_target_admission text,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  me_prof record;
  eff_dept_id uuid;
  eff_level text;
  clean_name text := regexp_replace(trim(coalesce(p_target_name, '')), '\s+', ' ', 'g');
  norm_name text := lower(regexp_replace(trim(coalesce(p_target_name, '')), '\s+', ' ', 'g'));
  clean_adm text := nullif(trim(coalesce(p_target_admission, '')), '');
  norm_adm text := nullif(lower(regexp_replace(trim(coalesce(p_target_admission, '')), '\s+', '', 'g')), '');
  clean_body text := trim(coalesce(p_body, ''));
  existing_uid uuid;
  existing_cid uuid;
  new_pending_id uuid;
begin
  if me is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required.');
  end if;
  if length(clean_body) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Message cannot be empty.');
  end if;
  if length(clean_name) < 2 and norm_adm is null then
    return jsonb_build_object('ok', false, 'error', 'Enter the student full name or admission number.');
  end if;

  select department_id, programme_level into me_prof from public.profiles where id = me limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Your profile is not ready yet. Please refresh and try again.');
  end if;
  if public.is_super_admin(me) then
    eff_dept_id := coalesce(p_department_id, me_prof.department_id);
    eff_level := coalesce(nullif(trim(p_programme_level), ''), me_prof.programme_level, 'ND 2');
  else
    eff_dept_id := me_prof.department_id;
    eff_level := coalesce(nullif(trim(me_prof.programme_level), ''), 'ND 2');
  end if;

  if norm_adm is not null then
    select id into existing_uid
    from public.profiles
    where admission_number_normalized = norm_adm
      and (public.is_super_admin(me) or (department_id is not distinct from eff_dept_id and programme_level = eff_level))
    limit 1;
  end if;

  if existing_uid is null and length(norm_name) >= 2 then
    select id into existing_uid
    from public.profiles
    where lower(regexp_replace(trim(full_name), '\s+', ' ', 'g')) = norm_name
      and (eff_dept_id is null or department_id = eff_dept_id)
      and programme_level = eff_level
    limit 1;
  end if;

  if existing_uid is not null and existing_uid <> me then
    select c.id into existing_cid
    from public.conversations c
    join public.conversation_members m1 on m1.conversation_id = c.id and m1.user_id = me
    join public.conversation_members m2 on m2.conversation_id = c.id and m2.user_id = existing_uid
    where c.conversation_type = 'direct'
    limit 1;

    if existing_cid is null then
      insert into public.conversations (conversation_type, created_by, department_id, programme_level)
      values ('direct', me, eff_dept_id, eff_level)
      returning id into existing_cid;

      insert into public.conversation_members (conversation_id, user_id, member_role)
      values (existing_cid, me, 'owner'), (existing_cid, existing_uid, 'member')
      on conflict do nothing;
    end if;

    insert into public.messages (conversation_id, sender_id, message_type, body)
    values (existing_cid, me, 'text', clean_body);

    return jsonb_build_object(
      'ok', true,
      'delivered_directly', true,
      'conversation_id', existing_cid
    );
  end if;

  insert into public.pending_student_messages (
    sender_id,
    department_id,
    programme_level,
    target_admission_number,
    target_admission_normalized,
    target_full_name,
    target_name_normalized,
    body
  )
  values (
    me,
    eff_dept_id,
    eff_level,
    clean_adm,
    norm_adm,
    coalesce(nullif(clean_name, ''), clean_adm, 'Student'),
    coalesce(nullif(norm_name, ''), norm_adm, 'student'),
    clean_body
  )
  returning id into new_pending_id;

  return jsonb_build_object(
    'ok', true,
    'delivered_directly', false,
    'pending_id', new_pending_id
  );
end;
$$;

create or replace function public.deliver_pending_messages_for_user(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  prof record;
  pmsg record;
  cid uuid;
  delivered_count integer := 0;
  prof_name_norm text;
  prof_has_real_adm boolean;
begin
  select id, full_name, admission_number, admission_number_normalized, department_id, programme_level
  into prof
  from public.profiles
  where id = p_user_id
  limit 1;

  if not found then
    return 0;
  end if;

  prof_name_norm := lower(regexp_replace(trim(coalesce(prof.full_name, '')), '\s+', ' ', 'g'));
  prof_has_real_adm := (
    prof.admission_number is not null
    and prof.admission_number not like 'NOADM-%'
    and prof.admission_number not like 'TEMP-%'
    and prof.admission_number not like 'LEC-%'
  );

  for pmsg in
    select *
    from public.pending_student_messages m
    where m.status = 'pending'
      and m.sender_id <> p_user_id
      and (m.department_id is null or m.department_id = prof.department_id)
      and coalesce(nullif(m.programme_level, ''), 'ND 2') = coalesce(nullif(prof.programme_level, ''), 'ND 2')
      and (
        (prof_has_real_adm and m.target_admission_normalized is not null and m.target_admission_normalized = prof.admission_number_normalized)
        or (
          length(prof_name_norm) >= 2
          and m.target_name_normalized = prof_name_norm
        )
      )
    order by m.created_at asc
  loop
    select c.id into cid
    from public.conversations c
    join public.conversation_members m1 on m1.conversation_id = c.id and m1.user_id = pmsg.sender_id
    join public.conversation_members m2 on m2.conversation_id = c.id and m2.user_id = p_user_id
    where c.conversation_type = 'direct'
    limit 1;

    if cid is null then
      insert into public.conversations (conversation_type, created_by, department_id, programme_level)
      values ('direct', pmsg.sender_id, coalesce(pmsg.department_id, prof.department_id), coalesce(pmsg.programme_level, prof.programme_level))
      returning id into cid;

      insert into public.conversation_members (conversation_id, user_id, member_role)
      values (cid, pmsg.sender_id, 'owner'), (cid, p_user_id, 'member')
      on conflict do nothing;
    end if;

    insert into public.messages (conversation_id, sender_id, message_type, body, created_at)
    values (cid, pmsg.sender_id, 'text', pmsg.body, pmsg.created_at);

    update public.pending_student_messages
    set status = 'delivered',
        claimed_by = p_user_id,
        claimed_at = now()
    where id = pmsg.id;

    delivered_count := delivered_count + 1;
  end loop;

  return delivered_count;
end;
$$;

-- 7. Strict Lecturer ND Separation in verify_lecturer_login, claim_lecturer_invite, and handle_new_user
create or replace function public.verify_lecturer_login(
  p_name text,
  p_code text,
  p_department_id uuid default null,
  p_programme_level text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  cleaned_name text := lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  cleaned_code text := upper(regexp_replace(trim(coalesce(p_code, '')), '\s+', '', 'g'));
  inv record;
  inv_level text;
  found_email text;
  dept_name text;
begin
  if length(cleaned_name) < 2 or length(cleaned_code) < 3 then
    return jsonb_build_object('ok', false, 'error', 'Enter your lecturer name and access code.');
  end if;

  select *
  into inv
  from public.lecturer_invites li
  where upper(regexp_replace(trim(li.staff_code), '\s+', '', 'g')) = cleaned_code
    and lower(regexp_replace(trim(li.full_name), '\s+', ' ', 'g')) = cleaned_name
    and li.is_active = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Invalid lecturer name or access code.');
  end if;

  inv_level := case
    when inv.programme_level in ('ND 1', 'ND 2') then inv.programme_level
    else 'ND 2'
  end;

  if p_department_id is not null and inv.department_id is not null and inv.department_id <> p_department_id then
    select name into dept_name from public.departments where id = inv.department_id;
    return jsonb_build_object(
      'ok', false,
      'error', 'This lecturer code is assigned to ' || coalesce(dept_name, 'another department') || '. Please switch department first.'
    );
  end if;

  if p_programme_level is not null and inv_level <> p_programme_level then
    return jsonb_build_object(
      'ok', false,
      'error', 'This lecturer code is assigned strictly to ' || inv_level || ' Lecturers. Please select ' || inv_level || '.'
    );
  end if;

  if inv.claimed_by is not null then
    select u.email into found_email from auth.users u where u.id = inv.claimed_by limit 1;
  end if;

  select name into dept_name from public.departments where id = inv.department_id;

  return jsonb_build_object(
    'ok', true,
    'claimed', (inv.claimed_by is not null and found_email is not null),
    'auth_email', found_email,
    'lecturer_name', inv.full_name,
    'staff_code', inv.staff_code,
    'email', inv.email,
    'department_id', inv.department_id,
    'department_name', dept_name,
    'programme_level', inv_level,
    'courses_taught', to_jsonb(coalesce(inv.courses_taught, '{}'::text[]))
  );
end;
$$;

grant execute on function public.verify_lecturer_login(text, text, uuid, text) to anon, authenticated;

create or replace function public.claim_lecturer_invite(
  p_name text,
  p_code text,
  p_department_id uuid default null,
  p_programme_level text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  cleaned_name text := lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  cleaned_code text := upper(regexp_replace(trim(coalesce(p_code, '')), '\s+', '', 'g'));
  inv record;
  dept_name text;
  resolved_dept_id uuid;
  resolved_level text;
begin
  if me is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in required.');
  end if;

  select *
  into inv
  from public.lecturer_invites li
  where upper(regexp_replace(trim(li.staff_code), '\s+', '', 'g')) = cleaned_code
    and lower(regexp_replace(trim(li.full_name), '\s+', ' ', 'g')) = cleaned_name
    and li.is_active = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Lecturer invite code was not found or is inactive.');
  end if;

  if inv.claimed_by is not null and inv.claimed_by <> me then
    return jsonb_build_object('ok', false, 'error', 'This lecturer code is already linked to an active account.');
  end if;

  resolved_dept_id := coalesce(inv.department_id, p_department_id);
  select name into dept_name from public.departments where id = resolved_dept_id limit 1;
  resolved_level := case
    when inv.programme_level in ('ND 1', 'ND 2') then inv.programme_level
    when p_programme_level in ('ND 1', 'ND 2') then p_programme_level
    else 'ND 2'
  end;

  insert into public.user_roles (user_id, role)
  values (me, 'admin')
  on conflict (user_id, role) do nothing;

  update public.lecturer_invites
  set claimed_by = me,
      programme_level = resolved_level
  where id = inv.id;

  update public.profiles
  set
    full_name = inv.full_name,
    department = coalesce(dept_name, department, 'Computer Science'),
    department_id = coalesce(resolved_dept_id, department_id),
    programme_level = resolved_level,
    is_lecturer = true,
    is_verified = true,
    account_status = 'active',
    staff_code = inv.staff_code,
    courses_taught = case
      when coalesce(array_length(courses_taught, 1), 0) > 0 then courses_taught
      else coalesce(inv.courses_taught, '{}'::text[])
    end,
    email = coalesce(nullif(email, ''), inv.email)
  where id = me;

  return jsonb_build_object(
    'ok', true,
    'lecturer_name', inv.full_name,
    'role', 'admin',
    'department_id', resolved_dept_id,
    'department_name', dept_name,
    'programme_level', resolved_level,
    'courses_taught', to_jsonb(coalesce(inv.courses_taught, '{}'::text[]))
  );
end;
$$;

grant execute on function public.claim_lecturer_invite(text, text, uuid, text) to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  require_approval boolean := false;
  initial_status text := 'active';
  raw_adm text := nullif(trim(coalesce(new.raw_user_meta_data->>'admission_number', '')), '');
  clean_adm text;
  norm_adm text;
  existing_adm_id uuid;
  roster_serial integer := null;
  roster_name text := null;
  roster_avatar text := null;
  meta_serial integer := null;
  is_lec boolean := false;
  chosen_name text;
  chosen_avatar text;
  raw_email text := nullif(
    trim(
      coalesce(
        new.raw_user_meta_data->>'contact_email',
        case
          when new.email is not null
            and new.email not ilike '%@students.zacast.edu.ng'
            and new.email not ilike '%@lecturers.zacast.edu.ng'
          then new.email
          else ''
        end,
        ''
      )
    ),
    ''
  );
  meta_dept_id uuid := null;
  meta_dept_name text := nullif(trim(coalesce(new.raw_user_meta_data->>'department', '')), '');
  meta_level text := nullif(trim(coalesce(new.raw_user_meta_data->>'programme_level', '')), '');
  normalized_level text;
  fallback_dept_id uuid := null;
  fallback_dept_name text := null;
begin
  begin
    is_lec := coalesce((new.raw_user_meta_data->>'is_lecturer')::boolean, false);
  exception when others then
    is_lec := false;
  end;

  begin
    select coalesce((setting_value->>'require_admin_approval')::boolean, false)
    into require_approval
    from public.app_settings
    where setting_key = 'registration';
  exception when others then
    require_approval := false;
  end;

  if coalesce(require_approval, false) and not is_lec then
    initial_status := 'pending';
  end if;

  begin
    if nullif(trim(coalesce(new.raw_user_meta_data->>'department_id', '')), '') is not null then
      meta_dept_id := (new.raw_user_meta_data->>'department_id')::uuid;
      select id, name into meta_dept_id, meta_dept_name
      from public.departments
      where id = meta_dept_id
      limit 1;
      if not found then
        meta_dept_id := null;
      end if;
    end if;
  exception when others then
    meta_dept_id := null;
  end;

  if meta_dept_id is null and meta_dept_name is not null then
    select id, name into meta_dept_id, meta_dept_name
    from public.departments
    where lower(trim(name)) = lower(meta_dept_name)
    limit 1;
  end if;

  if meta_dept_id is null then
    select id, name into fallback_dept_id, fallback_dept_name
    from public.departments
    order by (name = 'Computer Science') desc, created_at asc
    limit 1;
    meta_dept_id := fallback_dept_id;
    meta_dept_name := coalesce(meta_dept_name, fallback_dept_name, 'Computer Science');
  end if;

  normalized_level := case
    when meta_level in ('ND 1', 'ND 2') then meta_level
    else 'ND 2'
  end;

  if is_lec then
    clean_adm := 'LEC-' || upper(substr(replace(new.id::text, '-', ''), 1, 10));
  elsif raw_adm is not null and raw_adm not ilike 'NOADM-%' and raw_adm not ilike 'TEMP-%' and raw_adm not ilike 'LEC-%' then
    norm_adm := lower(regexp_replace(raw_adm, '\s+', '', 'g'));
    select id into existing_adm_id
    from public.profiles
    where admission_number_normalized = norm_adm
    limit 1;

    if existing_adm_id is null then
      clean_adm := raw_adm;
    else
      clean_adm := 'NOADM-' || upper(substr(replace(new.id::text, '-', ''), 1, 12));
    end if;

    begin
      select sr.serial_number, sr.full_name, sr.avatar_url
      into roster_serial, roster_name, roster_avatar
      from public.student_roster sr
      where sr.admission_number_normalized = norm_adm
      limit 1;
      if not found then
        roster_serial := null;
        roster_name := null;
        roster_avatar := null;
      end if;
    exception when others then
      roster_serial := null;
      roster_name := null;
      roster_avatar := null;
    end;
  else
    clean_adm := 'NOADM-' || upper(substr(replace(new.id::text, '-', ''), 1, 12));
  end if;

  begin
    meta_serial := nullif(trim(coalesce(new.raw_user_meta_data->>'serial_number', '')), '')::integer;
  exception when others then
    meta_serial := null;
  end;

  chosen_name := coalesce(
    nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), ''),
    nullif(trim(coalesce(roster_name, '')), ''),
    'New User'
  );
  chosen_avatar := coalesce(
    nullif(trim(coalesce(new.raw_user_meta_data->>'avatar_url', '')), ''),
    nullif(trim(coalesce(roster_avatar, '')), '')
  );

  insert into public.profiles (
    id,
    full_name,
    admission_number,
    serial_number,
    phone_number,
    email,
    avatar_url,
    department,
    department_id,
    programme_level,
    account_status,
    is_lecturer
  )
  values (
    new.id,
    chosen_name,
    clean_adm,
    coalesce(meta_serial, roster_serial),
    coalesce(trim(coalesce(new.raw_user_meta_data->>'phone_number', '')), ''),
    raw_email,
    chosen_avatar,
    coalesce(meta_dept_name, 'Computer Science'),
    meta_dept_id,
    normalized_level,
    initial_status,
    is_lec
  )
  on conflict (id) do update
    set full_name = excluded.full_name,
        department = excluded.department,
        department_id = coalesce(excluded.department_id, public.profiles.department_id),
        programme_level = excluded.programme_level,
        is_lecturer = excluded.is_lecturer,
        email = coalesce(excluded.email, public.profiles.email);

  begin
    insert into public.user_roles (user_id, role)
    values (new.id, 'user')
    on conflict (user_id, role) do nothing;
  exception when others then null;
  end;

  begin
    insert into public.user_preferences (user_id)
    values (new.id)
    on conflict (user_id) do nothing;
  exception when others then null;
  end;

  begin
    perform public.deliver_pending_messages_for_user(new.id);
  exception when others then null;
  end;

  return new;
end;
$$;

-- 8. Super Admin Combined Group Enrollment & Group Admin Assignment RPCs
create or replace function public.enroll_scope_in_group(
  p_group_id uuid,
  p_department_id uuid default null,
  p_programme_level text default 'All',
  p_admin_user_ids uuid[] default '{}',
  p_auto_add_members boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  grp record;
  target_lvl text := coalesce(nullif(trim(p_programme_level), ''), 'All');
  enrolled_members integer := 0;
  assigned_admins integer := 0;
  aid uuid;
begin
  if me is null or not public.is_super_admin(me) then
    return jsonb_build_object('ok', false, 'error', 'Only Super Admin can enroll cross-level groups.');
  end if;

  select id, conversation_id into grp
  from public.groups
  where id = p_group_id
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Group not found.');
  end if;

  if p_auto_add_members then
    with target_users as (
      select p.id
      from public.profiles p
      where p.account_status = 'active'
        and (p_department_id is null or p.department_id = p_department_id)
        and (target_lvl = 'All' or p.programme_level = target_lvl)
    ),
    ins_gm as (
      insert into public.group_members (group_id, user_id, group_role, added_by)
      select grp.id, tu.id, 'member', me
      from target_users tu
      on conflict (group_id, user_id) do nothing
      returning user_id
    )
    select count(*) into enrolled_members from ins_gm;

    if grp.conversation_id is not null then
      insert into public.conversation_members (conversation_id, user_id, member_role)
      select grp.conversation_id, p.id, 'member'
      from public.profiles p
      where p.account_status = 'active'
        and (p_department_id is null or p.department_id = p_department_id)
        and (target_lvl = 'All' or p.programme_level = target_lvl)
      on conflict (conversation_id, user_id) do nothing;
    end if;
  end if;

  if p_admin_user_ids is not null and array_length(p_admin_user_ids, 1) > 0 then
    foreach aid in array p_admin_user_ids
    loop
      if aid is not null then
        insert into public.group_members (group_id, user_id, group_role, added_by)
        values (grp.id, aid, 'leader', me)
        on conflict (group_id, user_id) do update
          set group_role = 'leader';

        if grp.conversation_id is not null then
          insert into public.conversation_members (conversation_id, user_id, member_role)
          values (grp.conversation_id, aid, 'moderator')
          on conflict (conversation_id, user_id) do update
            set member_role = case
              when public.conversation_members.member_role = 'owner' then 'owner'
              else 'moderator'
            end;
        end if;
        assigned_admins := assigned_admins + 1;
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'enrolled_members', enrolled_members,
    'assigned_admins', assigned_admins
  );
end;
$$;

grant execute on function public.enroll_scope_in_group(uuid, uuid, text, uuid[], boolean) to authenticated;

create or replace function public.set_group_admin_role(
  p_group_id uuid,
  p_user_id uuid,
  p_is_admin boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  grp record;
  next_group_role text := case when p_is_admin then 'leader' else 'member' end;
begin
  if me is null or not public.is_group_leader(p_group_id, me) then
    return jsonb_build_object('ok', false, 'error', 'Only Group Admins or Super Admin can assign group admins.');
  end if;

  select id, conversation_id, department_id, programme_level into grp
  from public.groups
  where id = p_group_id
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Group not found.');
  end if;

  if not public.is_super_admin(me) and not public.matches_scope(grp.department_id, grp.programme_level, p_user_id) then
    return jsonb_build_object('ok', false, 'error', 'Target user does not belong to this group Department/ND level.');
  end if;

  insert into public.group_members (group_id, user_id, group_role, added_by)
  values (grp.id, p_user_id, next_group_role, me)
  on conflict (group_id, user_id) do update
    set group_role = next_group_role;

  if grp.conversation_id is not null then
    insert into public.conversation_members (conversation_id, user_id, member_role)
    values (grp.conversation_id, p_user_id, case when p_is_admin then 'moderator' else 'member' end)
    on conflict (conversation_id, user_id) do update
      set member_role = case
        when public.conversation_members.member_role = 'owner' then 'owner'
        when p_is_admin then 'moderator'
        else 'member'
      end;
  end if;

  return jsonb_build_object('ok', true, 'group_role', next_group_role);
end;
$$;

grant execute on function public.set_group_admin_role(uuid, uuid, boolean) to authenticated;

commit;
