-- ZACAST CS CONNECT - Migration 002: Extensions, Triggers, Privacy Enforcement & Secure RPCs
-- Run this in Supabase SQL Editor AFTER 001_initial_schema.sql

begin;

-- 1. User preferences (theme, privacy, notification settings)
create table if not exists public.user_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  theme text not null default 'light' check (theme in ('light', 'dark', 'system')),
  show_online_status boolean not null default true,
  show_last_seen boolean not null default true,
  read_receipts_enabled boolean not null default true,
  default_status_privacy text not null default 'everyone' check (default_status_privacy in ('everyone', 'contacts', 'selected')),
  sound_enabled boolean not null default true,
  vibration_enabled boolean not null default true,
  push_messages boolean not null default true,
  push_groups boolean not null default true,
  push_documents boolean not null default true,
  push_calls boolean not null default true,
  push_status boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.user_preferences enable row level security;
create policy "prefs_owner_manage" on public.user_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 2. Status selected-audience & mutes
create table if not exists public.status_allowed_viewers (
  status_id uuid not null references public.statuses(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  primary key (status_id, viewer_id)
);
alter table public.status_allowed_viewers enable row level security;
create policy "status_allowed_owner_manage" on public.status_allowed_viewers for all to authenticated
  using (exists (select 1 from public.statuses s where s.id = status_id and s.user_id = auth.uid()))
  with check (exists (select 1 from public.statuses s where s.id = status_id and s.user_id = auth.uid()));
create policy "status_allowed_viewer_read" on public.status_allowed_viewers for select to authenticated
  using (viewer_id = auth.uid());

create table if not exists public.status_mutes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  muted_user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, muted_user_id)
);
alter table public.status_mutes enable row level security;
create policy "status_mutes_owner_manage" on public.status_mutes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "statuses_read_visible" on public.statuses;
create policy "statuses_read_visible" on public.statuses for select to authenticated
  using (
    expires_at > now()
    and not exists (
      select 1 from public.blocked_users b
      where (b.blocker_id = auth.uid() and b.blocked_id = statuses.user_id)
         or (b.blocker_id = statuses.user_id and b.blocked_id = auth.uid())
    )
    and (
      user_id = auth.uid()
      or public.is_admin()
      or privacy = 'everyone'
      or (privacy = 'contacts' and exists (
        select 1 from public.conversations c
        join public.conversation_members a on a.conversation_id = c.id
        join public.conversation_members b on b.conversation_id = c.id
        where c.conversation_type = 'direct' and a.user_id = auth.uid() and b.user_id = statuses.user_id
      ))
      or (privacy = 'selected' and exists (
        select 1 from public.status_allowed_viewers sav
        where sav.status_id = statuses.id and sav.viewer_id = auth.uid()
      ))
    )
  );

-- 3. Message delete-for-self + deduplication + pinned group messages
create table if not exists public.message_hidden_for (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  hidden_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
alter table public.message_hidden_for enable row level security;
create policy "message_hidden_owner_manage" on public.message_hidden_for for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table public.messages add column if not exists client_msg_id text;
create unique index if not exists messages_client_dedup_idx
  on public.messages(conversation_id, sender_id, client_msg_id)
  where client_msg_id is not null;

alter table public.groups add column if not exists pinned_message_id uuid references public.messages(id) on delete set null;

-- 4. Group join requests (when join_approval_required = true)
create table if not exists public.group_join_requests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_status text not null default 'pending' check (request_status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (group_id, user_id)
);
alter table public.group_join_requests enable row level security;
create policy "group_join_requests_read" on public.group_join_requests for select to authenticated
  using (user_id = auth.uid() or public.is_group_leader(group_id));
create policy "group_join_requests_insert_self" on public.group_join_requests for insert to authenticated
  with check (user_id = auth.uid());
create policy "group_join_requests_leader_update" on public.group_join_requests for update to authenticated
  using (public.is_group_leader(group_id)) with check (public.is_group_leader(group_id));

-- 5. Admin audit trail
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.audit_logs enable row level security;
create policy "audit_logs_admin_read" on public.audit_logs for select to authenticated
  using (public.is_admin());
create policy "audit_logs_admin_insert" on public.audit_logs for insert to authenticated
  with check (public.is_admin() and actor_id = auth.uid());

-- 6. Default document categories & app settings
insert into public.document_categories (name, description) values
  ('Lecture Notes', 'Course handouts, lecture slides, and study notes'),
  ('Course Outlines & Syllabus', 'ND 2 curriculum, syllabus, and scheme of work'),
  ('Past Questions', 'Examination and test past question papers'),
  ('Assignments & Labs', 'Practical lab manuals and programming assignments'),
  ('Department Notices', 'Official announcements, memos, and timetables'),
  ('Project Guidelines', 'ND 2 seminar and final project templates')
on conflict (name) do nothing;

insert into public.app_settings (setting_key, setting_value) values
  ('registration', '{"require_admin_approval": false, "allow_new_registrations": true}'::jsonb),
  ('branding', '{"app_name": "ZACAST CS CONNECT", "department": "Computer Science Department ND 2"}'::jsonb)
on conflict (setting_key) do nothing;

-- 7. Update handle_new_user to respect require_admin_approval & create default preferences
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  require_approval boolean := false;
  initial_status text := 'active';
begin
  select coalesce((setting_value->>'require_admin_approval')::boolean, false)
  into require_approval
  from public.app_settings
  where setting_key = 'registration';

  if require_approval then
    initial_status := 'pending';
  end if;

  insert into public.profiles (id, full_name, admission_number, phone_number, programme_level, account_status)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'New User'),
    coalesce(nullif(trim(new.raw_user_meta_data->>'admission_number'), ''), 'TEMP-' || replace(new.id::text, '-', '')),
    coalesce(trim(new.raw_user_meta_data->>'phone_number'), ''),
    coalesce(nullif(trim(new.raw_user_meta_data->>'programme_level'), ''), 'ND 2'),
    initial_status
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'user')
  on conflict (user_id, role) do nothing;

  insert into public.user_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end $$;

-- 8. Secure login identity resolution RPC (Admission Number OR Full Name -> Auth email handle)
-- Never exposes passwords or private profile lists. Rejects ambiguous full names.
create or replace function public.resolve_login_handle(p_identifier text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  cleaned text := trim(coalesce(p_identifier, ''));
  norm_adm text := lower(regexp_replace(trim(coalesce(p_identifier, '')), '\s+', '', 'g'));
  matched_count int := 0;
  found_email text;
  found_status text;
begin
  if length(cleaned) < 2 then
    return jsonb_build_object('ok', false, 'error', 'Enter your admission number or full name.');
  end if;

  -- First check unique admission number
  select u.email, p.account_status
  into found_email, found_status
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.admission_number_normalized = norm_adm
  limit 1;

  if found_email is not null then
    return jsonb_build_object('ok', true, 'email', found_email, 'account_status', found_status);
  end if;

  -- Otherwise check full name (must be unique)
  select count(*) into matched_count
  from public.profiles p
  where lower(trim(p.full_name)) = lower(cleaned);

  if matched_count = 0 then
    return jsonb_build_object('ok', false, 'error', 'No account found matching that admission number or full name.');
  elsif matched_count > 1 then
    return jsonb_build_object('ok', false, 'ambiguous', true, 'error', 'Multiple accounts share this full name. Please sign in using your unique admission number.');
  end if;

  select u.email, p.account_status
  into found_email, found_status
  from public.profiles p
  join auth.users u on u.id = p.id
  where lower(trim(p.full_name)) = lower(cleaned)
  limit 1;

  return jsonb_build_object('ok', true, 'email', found_email, 'account_status', found_status);
end $$;

revoke all on function public.resolve_login_handle(text) from public;
grant execute on function public.resolve_login_handle(text) to anon, authenticated;

-- 9. Check admission number uniqueness cleanly during signup
create or replace function public.is_admission_number_available(p_admission_number text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1 from public.profiles
    where admission_number_normalized = lower(regexp_replace(trim(coalesce(p_admission_number, '')), '\s+', '', 'g'))
  );
$$;
grant execute on function public.is_admission_number_available(text) to anon, authenticated;

-- 10. Atomic Get-or-Create 1-to-1 Direct Conversation
create or replace function public.get_or_create_direct_conversation(p_other_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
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

  select c.id into existing_cid
  from public.conversations c
  join public.conversation_members m1 on m1.conversation_id = c.id and m1.user_id = me
  join public.conversation_members m2 on m2.conversation_id = c.id and m2.user_id = p_other_user_id
  where c.conversation_type = 'direct'
  limit 1;

  if existing_cid is not null then
    return existing_cid;
  end if;

  insert into public.conversations (conversation_type, created_by)
  values ('direct', me)
  returning id into new_cid;

  insert into public.conversation_members (conversation_id, user_id, member_role)
  values
    (new_cid, me, 'owner'),
    (new_cid, p_other_user_id, 'member')
  on conflict do nothing;

  return new_cid;
end $$;
grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;

-- 11. Join Group via Invite Code
create or replace function public.join_group_by_invite_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  g record;
  inv record;
  clean_code text := trim(coalesce(p_code, ''));
begin
  if me is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required');
  end if;

  select * into g from public.groups where invite_code = clean_code and is_active = true limit 1;
  if g.id is null then
    select * into inv from public.group_invites
    where invite_code = clean_code and is_active = true
      and (expires_at is null or expires_at > now())
      and (max_uses is null or use_count < max_uses)
    limit 1;
    if inv.id is not null then
      select * into g from public.groups where id = inv.group_id and is_active = true limit 1;
    end if;
  end if;

  if g.id is null then
    return jsonb_build_object('ok', false, 'error', 'Invalid or expired group invite code.');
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

  if inv.id is not null then
    update public.group_invites set use_count = use_count + 1 where id = inv.id;
  end if;

  return jsonb_build_object('ok', true, 'group_id', g.id, 'conversation_id', g.conversation_id, 'status', 'joined');
end $$;
grant execute on function public.join_group_by_invite_code(text) to authenticated;

-- 12. Increment document download count safely
create or replace function public.increment_document_download(p_doc_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.documents
  set download_count = download_count + 1
  where id = p_doc_id and (is_published = true or public.is_admin(auth.uid()));
$$;
grant execute on function public.increment_document_download(uuid) to authenticated;

-- 13. Trigger: keep conversations.last_message_id & last_message_at updated + create notifications
create or replace function public.on_message_inserted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  conv_type text;
  conv_title text;
  sender_name text;
  member_rec record;
  notif_type text;
  notif_title text;
  notif_body text;
begin
  update public.conversations
  set last_message_id = new.id,
      last_message_at = new.created_at,
      updated_at = now()
  where id = new.conversation_id;

  select conversation_type, title into conv_type, conv_title
  from public.conversations where id = new.conversation_id;

  select full_name into sender_name from public.profiles where id = new.sender_id;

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
    insert into public.notifications (recipient_id, actor_id, notification_type, title, body, entity_type, entity_id)
    values (member_rec.user_id, new.sender_id, notif_type, notif_title, left(notif_body, 180), 'conversation', new.conversation_id);
  end loop;

  return new;
end $$;

drop trigger if exists trg_on_message_inserted on public.messages;
create trigger trg_on_message_inserted
  after insert on public.messages
  for each row execute procedure public.on_message_inserted();

-- 14. Trigger: notify active users when a department document is published
create or replace function public.on_document_published()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_published = true and (tg_op = 'INSERT' or coalesce(old.is_published, false) = false) then
    insert into public.notifications (recipient_id, actor_id, notification_type, title, body, entity_type, entity_id)
    select p.id, new.uploaded_by, 'document', 'New Department Document', new.title, 'document', new.id
    from public.profiles p
    where p.account_status = 'active' and p.id <> coalesce(new.uploaded_by, '00000000-0000-0000-0000-000000000000'::uuid);
  end if;
  return new;
end $$;

drop trigger if exists trg_on_document_published on public.documents;
create trigger trg_on_document_published
  after insert or update on public.documents
  for each row execute procedure public.on_document_published();

-- 15. Announcement-only group enforcement at DB level
create or replace function public.enforce_group_announcement_posting()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  grp record;
begin
  select g.id, g.is_announcement_group into grp
  from public.groups g
  where g.conversation_id = new.conversation_id
  limit 1;

  if grp.id is not null and grp.is_announcement_group = true then
    if not public.is_group_leader(grp.id, new.sender_id) then
      raise exception 'Only group leaders and admins can post in this announcement group.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_enforce_group_announcement on public.messages;
create trigger trg_enforce_group_announcement
  before insert on public.messages
  for each row execute procedure public.enforce_group_announcement_posting();

-- 16. Add calls & groups to realtime publication
do $$
declare t text;
begin
  foreach t in array array['calls', 'groups', 'group_join_requests', 'user_roles']
  loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t)
    then execute format('alter publication supabase_realtime add table public.%I', t); end if;
  end loop;
end $$;

commit;
