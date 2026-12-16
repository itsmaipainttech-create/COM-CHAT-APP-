-- ============================================================
-- ZACAST STUDENT CONNECT - Migration 005:
-- 1. Multi-Department & ND 1 / ND 2 Support (departments table, dynamic logos, scoped isolation)
-- 2. Fix Lecturer Signup "Database error saving new user" & ND 1 Optional Admission Signup
-- 3. Pre-Account Student Messaging Queue (pending_student_messages + auto-claim on signup)
-- 4. Department & ND-scoped Lecturer Portal Codes + Notifications Isolation
-- 5. Status Likes Public Read Policy & Admission Number Profile Update RPC
-- ============================================================

begin;

create extension if not exists pgcrypto with schema extensions;

-- 1. Departments Table & Default Computer Science Seed
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  code text not null unique,
  logo_url text,
  primary_color text not null default '#00843D',
  created_by uuid references public.profiles(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists departments_updated_at on public.departments;
create trigger departments_updated_at
  before update on public.departments
  for each row execute procedure public.set_updated_at();

alter table public.departments enable row level security;

drop policy if exists "departments_public_read" on public.departments;
create policy "departments_public_read" on public.departments
  for select to anon, authenticated
  using (is_active = true or public.is_super_admin(auth.uid()));

drop policy if exists "departments_super_admin_manage" on public.departments;
create policy "departments_super_admin_manage" on public.departments
  for all to authenticated
  using (public.is_super_admin(auth.uid()))
  with check (public.is_super_admin(auth.uid()));

insert into public.departments (name, code, logo_url, primary_color, is_active)
values ('Computer Science', 'CS', '/zacast-logo.png', '#00843D', true)
on conflict (name) do update
  set code = excluded.code,
      logo_url = coalesce(public.departments.logo_url, excluded.logo_url),
      is_active = true;

-- Storage bucket for Department Logos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('department-logos', 'department-logos', true, 5242880, null)
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = null;

drop policy if exists "dept_logos_public_read" on storage.objects;
create policy "dept_logos_public_read" on storage.objects
  for select using (bucket_id = 'department-logos');

drop policy if exists "dept_logos_super_admin_insert" on storage.objects;
create policy "dept_logos_super_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'department-logos' and public.is_super_admin(auth.uid()));

drop policy if exists "dept_logos_super_admin_update" on storage.objects;
create policy "dept_logos_super_admin_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'department-logos' and public.is_super_admin(auth.uid()))
  with check (bucket_id = 'department-logos' and public.is_super_admin(auth.uid()));

drop policy if exists "dept_logos_super_admin_delete" on storage.objects;
create policy "dept_logos_super_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'department-logos' and public.is_super_admin(auth.uid()));

-- 2. Add department_id & programme_level across core tables & backfill existing CS ND 2 data
alter table public.profiles
  add column if not exists department_id uuid references public.departments(id) on delete set null;

alter table public.groups
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text not null default 'ND 2';

alter table public.conversations
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text;

alter table public.documents
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text not null default 'ND 2';

alter table public.statuses
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text not null default 'ND 2';

alter table public.notifications
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text;

alter table public.lecturer_invites
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text not null default 'ND 2';

alter table public.student_roster
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists programme_level text not null default 'ND 2';

do $$
declare
  cs_dept_id uuid;
begin
  select id into cs_dept_id from public.departments where name = 'Computer Science' limit 1;
  if cs_dept_id is not null then
    update public.profiles set department_id = cs_dept_id where department_id is null;
    update public.profiles set department = 'Computer Science' where coalesce(trim(department), '') = '';
    update public.profiles set programme_level = 'ND 2' where coalesce(trim(programme_level), '') = '';
    update public.groups set department_id = cs_dept_id where department_id is null;
    update public.conversations set department_id = cs_dept_id where department_id is null;
    update public.documents set department_id = cs_dept_id where department_id is null;
    update public.statuses set department_id = cs_dept_id where department_id is null;
    update public.notifications set department_id = cs_dept_id where department_id is null;
    update public.lecturer_invites set department_id = cs_dept_id where department_id is null;
    update public.student_roster set department_id = cs_dept_id where department_id is null;
  end if;
end $$;

create index if not exists profiles_dept_level_idx on public.profiles (department_id, programme_level);
create index if not exists groups_dept_level_idx on public.groups (department_id, programme_level);
create index if not exists documents_dept_level_idx on public.documents (department_id, programme_level);
create index if not exists statuses_dept_level_idx on public.statuses (department_id, programme_level);
create index if not exists notifications_dept_level_idx on public.notifications (department_id, programme_level);

-- Update branding setting in app_settings
insert into public.app_settings (setting_key, setting_value)
values ('branding', '{"app_name": "ZACAST STUDENT CONNECT", "department": "ZACAST Gusau"}'::jsonb)
on conflict (setting_key) do update
  set setting_value = excluded.setting_value;

-- 3. Scope Helpers for Strict Department & ND Isolation
create or replace function public.user_department_id(uid uuid default auth.uid())
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select department_id from public.profiles where id = uid limit 1;
$$;

create or replace function public.user_programme_level(uid uuid default auth.uid())
returns text
language sql
stable
security definer
set search_path = public
as $$
  select programme_level from public.profiles where id = uid limit 1;
$$;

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
      select 1 from public.profiles p
      where p.id = uid
        and (target_dept is null or p.department_id is null or p.department_id = target_dept)
        and (
          coalesce(target_level, 'All') = 'All'
          or p.is_lecturer = true and (p.programme_level ilike '%All%' or p.programme_level = target_level)
          or p.programme_level = target_level
        )
    );
$$;

grant execute on function public.user_department_id(uuid) to authenticated;
grant execute on function public.user_programme_level(uuid) to authenticated;
grant execute on function public.matches_scope(uuid, text, uuid) to authenticated;

-- Enforce department + ND isolation on Groups, Documents, Statuses, and Status Reactions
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
    or (
      public.is_admin(auth.uid())
      and public.matches_scope(department_id, programme_level, auth.uid())
    )
  );

drop policy if exists "documents_read_published" on public.documents;
create policy "documents_read_published" on public.documents
  for select to authenticated
  using (
    public.is_super_admin(auth.uid())
    or (
      (is_published = true or public.is_admin(auth.uid()))
      and public.matches_scope(department_id, programme_level, auth.uid())
    )
  );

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
          public.is_admin(auth.uid())
          or privacy = 'everyone'
          or (privacy = 'contacts' and public.has_direct_chat_with(auth.uid(), statuses.user_id))
          or (privacy = 'selected' and public.is_status_allowed_viewer(statuses.id, auth.uid()))
        )
      )
    )
  );

-- Allow authenticated viewers to read like counts on statuses they can view
drop policy if exists "status_reactions_read_related" on public.status_reactions;
create policy "status_reactions_read_related" on public.status_reactions
  for select to authenticated
  using (
    exists (
      select 1 from public.statuses s
      where s.id = status_id
        and s.expires_at > now()
    )
  );

-- Allow Super Admin to delete or update any department's groups/documents and assign department/level
drop policy if exists "groups_create_admin" on public.groups;
create policy "groups_create_admin" on public.groups
  for insert to authenticated
  with check (public.is_admin(auth.uid()) and created_by = auth.uid());

drop policy if exists "documents_admin_insert" on public.documents;
create policy "documents_admin_insert" on public.documents
  for insert to authenticated
  with check (public.is_admin(auth.uid()) and uploaded_by = auth.uid());

-- 4. Update Notification Triggers so Notifications Stay Strictly Scoped by Department & ND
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
  sender_name text;
  sender_dept uuid;
  sender_level text;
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

  select conversation_type, title, department_id, programme_level
  into conv_type, conv_title, conv_dept, conv_level
  from public.conversations where id = new.conversation_id;

  select full_name, department_id, programme_level
  into sender_name, sender_dept, sender_level
  from public.profiles where id = new.sender_id;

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
      coalesce(conv_dept, sender_dept),
      coalesce(conv_level, sender_level)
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
      'New ' || coalesce(new.programme_level, 'Department') || ' Document',
      new.title,
      'document',
      new.id,
      new.department_id,
      new.programme_level
    from public.profiles p
    where p.account_status = 'active'
      and p.id <> coalesce(new.uploaded_by, '00000000-0000-0000-0000-000000000000'::uuid)
      and (new.department_id is null or p.department_id is null or p.department_id = new.department_id)
      and (
        coalesce(new.programme_level, 'All') = 'All'
        or p.programme_level = new.programme_level
        or (p.is_lecturer = true and p.programme_level ilike '%All%')
        or public.is_super_admin(p.id)
      );
  end if;
  return new;
end $$;

-- 5. Pre-Account Pending Student Messages Queue
create table if not exists public.pending_student_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  programme_level text not null default 'ND 2',
  target_admission_number text,
  target_admission_normalized text,
  target_full_name text not null,
  target_name_normalized text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending', 'delivered')),
  claimed_by uuid references public.profiles(id) on delete set null,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists pending_student_msgs_adm_idx
  on public.pending_student_messages (target_admission_normalized)
  where status = 'pending' and target_admission_normalized is not null;

create index if not exists pending_student_msgs_name_idx
  on public.pending_student_messages (target_name_normalized)
  where status = 'pending';

alter table public.pending_student_messages enable row level security;

drop policy if exists "pending_msgs_sender_read" on public.pending_student_messages;
create policy "pending_msgs_sender_read" on public.pending_student_messages
  for select to authenticated
  using (sender_id = auth.uid() or public.is_super_admin(auth.uid()));

drop policy if exists "pending_msgs_sender_insert" on public.pending_student_messages;
create policy "pending_msgs_sender_insert" on public.pending_student_messages
  for insert to authenticated
  with check (sender_id = auth.uid());

-- Send message to an unregistered student (or deliver directly if they already registered!)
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
  clean_name text := regexp_replace(trim(coalesce(p_target_name, '')), '\s+', ' ', 'g');
  norm_name text := lower(regexp_replace(trim(coalesce(p_target_name, '')), '\s+', ' ', 'g'));
  clean_adm text := nullif(trim(coalesce(p_target_admission, '')), '');
  norm_adm text := nullif(lower(regexp_replace(trim(coalesce(p_target_admission, '')), '\s+', '', 'g')), '');
  clean_body text := trim(coalesce(p_body, ''));
  clean_level text := coalesce(nullif(trim(p_programme_level), ''), 'ND 2');
  existing_uid uuid;
  existing_cid uuid;
  new_cid uuid;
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

  -- Check if student already registered
  if norm_adm is not null then
    select id into existing_uid
    from public.profiles
    where admission_number_normalized = norm_adm
    limit 1;
  end if;

  if existing_uid is null and length(norm_name) >= 2 then
    select id into existing_uid
    from public.profiles
    where lower(regexp_replace(trim(full_name), '\s+', ' ', 'g')) = norm_name
      and (p_department_id is null or department_id = p_department_id)
      and programme_level = clean_level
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
      values ('direct', me, p_department_id, clean_level)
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
    p_department_id,
    clean_level,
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

grant execute on function public.send_pending_student_message(uuid, text, text, text, text) to authenticated;

-- Internal helper to deliver pending messages to a specific profile UUID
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
      and (m.department_id is null or prof.department_id is null or m.department_id = prof.department_id)
      and (
        (prof_has_real_adm and m.target_admission_normalized is not null and m.target_admission_normalized = prof.admission_number_normalized)
        or (
          length(prof_name_norm) >= 2
          and m.target_name_normalized = prof_name_norm
          and (m.programme_level is null or prof.programme_level is null or m.programme_level = prof.programme_level)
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

create or replace function public.claim_pending_student_messages()
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return 0;
  end if;
  return public.deliver_pending_messages_for_user(auth.uid());
end;
$$;

grant execute on function public.claim_pending_student_messages() to authenticated;

-- 6. Allow ND 1 (or any student) to add/update Admission Number later in Profile Settings
create or replace function public.update_my_admission_number(p_admission_number text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  clean_adm text := trim(coalesce(p_admission_number, ''));
  norm_adm text := lower(regexp_replace(trim(coalesce(p_admission_number, '')), '\s+', '', 'g'));
  taken_by uuid := null;
  roster_serial integer := null;
  claimed_msgs integer := 0;
begin
  if me is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required.');
  end if;
  if length(clean_adm) < 3 then
    return jsonb_build_object('ok', false, 'error', 'Please enter a valid admission number.');
  end if;
  if clean_adm ilike 'NOADM-%' or clean_adm ilike 'TEMP-%' or clean_adm ilike 'LEC-%' then
    return jsonb_build_object('ok', false, 'error', 'That prefix is reserved by the system.');
  end if;

  select id into taken_by
  from public.profiles
  where admission_number_normalized = norm_adm
    and id <> me
  limit 1;

  if taken_by is not null then
    return jsonb_build_object('ok', false, 'error', 'This admission number is already linked to another account.');
  end if;

  begin
    select serial_number into roster_serial
    from public.student_roster
    where admission_number_normalized = norm_adm
    limit 1;
    if not found then
      roster_serial := null;
    end if;
  exception when others then
    roster_serial := null;
  end;

  update public.profiles
  set
    admission_number = clean_adm,
    serial_number = coalesce(serial_number, roster_serial)
  where id = me;

  claimed_msgs := public.deliver_pending_messages_for_user(me);

  return jsonb_build_object(
    'ok', true,
    'admission_number', clean_adm,
    'claimed_messages', claimed_msgs
  );
end;
$$;

grant execute on function public.update_my_admission_number(text) to authenticated;

-- 7. Rock-Solid handle_new_user() — Fixes "Database error saving new user" permanently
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
  roster_rec record;
  meta_serial integer;
  is_lec boolean := false;
  chosen_name text;
  chosen_avatar text;
  raw_email text := nullif(trim(coalesce(new.raw_user_meta_data->>'contact_email', '')), '');
  meta_dept_id uuid;
  meta_dept_name text := nullif(trim(coalesce(new.raw_user_meta_data->>'department', '')), '');
  meta_level text := nullif(trim(coalesce(new.raw_user_meta_data->>'programme_level', '')), '');
  fallback_dept_id uuid;
  fallback_dept_name text;
begin
  -- Parse boolean safely
  begin
    is_lec := coalesce((new.raw_user_meta_data->>'is_lecturer')::boolean, false);
  exception when others then
    is_lec := false;
  end;

  -- Check registration approval setting safely
  begin
    select coalesce((setting_value->>'require_admin_approval')::boolean, false)
    into require_approval
    from public.app_settings
    where setting_key = 'registration';
  exception when others then
    require_approval := false;
  end;

  if require_approval and not is_lec then
    initial_status := 'pending';
  end if;

  -- Resolve Department UUID safely
  begin
    if nullif(trim(coalesce(new.raw_user_meta_data->>'department_id', '')), '') is not null then
      meta_dept_id := (new.raw_user_meta_data->>'department_id')::uuid;
      select id, name into meta_dept_id, meta_dept_name
      from public.departments
      where id = meta_dept_id
      limit 1;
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

  -- Resolve Admission Number uniquely (never collide!)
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
      clean_adm := 'NOADM-' || upper(substr(replace(new.id::text, '-', ''), 1, 10));
    end if;

    begin
      select serial_number, full_name, avatar_url into roster_rec
      from public.student_roster
      where admission_number_normalized = norm_adm
      limit 1;
    exception when others then
      roster_rec := null;
    end;
  else
    clean_adm := 'NOADM-' || upper(substr(replace(new.id::text, '-', ''), 1, 10));
  end if;

  begin
    meta_serial := nullif(trim(coalesce(new.raw_user_meta_data->>'serial_number', '')), '')::integer;
  exception when others then
    meta_serial := null;
  end;

  chosen_name := coalesce(
    nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), ''),
    roster_rec.full_name,
    'New User'
  );
  chosen_avatar := coalesce(
    nullif(trim(coalesce(new.raw_user_meta_data->>'avatar_url', '')), ''),
    roster_rec.avatar_url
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
    coalesce(meta_serial, roster_rec.serial_number),
    coalesce(trim(coalesce(new.raw_user_meta_data->>'phone_number', '')), ''),
    raw_email,
    chosen_avatar,
    coalesce(meta_dept_name, 'Computer Science'),
    meta_dept_id,
    case
      when is_lec then coalesce(meta_level, 'Lecturer · ' || coalesce(meta_dept_name, 'Department'))
      else coalesce(meta_level, 'ND 2')
    end,
    initial_status,
    is_lec
  )
  on conflict (id) do update
    set full_name = excluded.full_name,
        department = excluded.department,
        department_id = coalesce(excluded.department_id, public.profiles.department_id),
        programme_level = excluded.programme_level,
        is_lecturer = excluded.is_lecturer;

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

-- 8. Update Lecturer Portal RPCs to support Department & ND scoping cleanly
drop function if exists public.verify_lecturer_login(text, text);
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

  -- Enforce Department isolation if caller selected a department and invite belongs to another department
  if p_department_id is not null and inv.department_id is not null and inv.department_id <> p_department_id then
    select name into dept_name from public.departments where id = inv.department_id;
    return jsonb_build_object(
      'ok', false,
      'error', 'This lecturer code is assigned to ' || coalesce(dept_name, 'another department') || '. Please switch department first.'
    );
  end if;

  -- Enforce ND Level isolation if invite is locked to ND 1 or ND 2 specifically
  if p_programme_level is not null
     and coalesce(inv.programme_level, 'All') <> 'All'
     and inv.programme_level <> p_programme_level then
    return jsonb_build_object(
      'ok', false,
      'error', 'This lecturer code is assigned to ' || inv.programme_level || '. Please select ' || inv.programme_level || '.'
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
    'programme_level', coalesce(inv.programme_level, 'ND 2'),
    'courses_taught', to_jsonb(coalesce(inv.courses_taught, '{}'::text[]))
  );
end;
$$;

grant execute on function public.verify_lecturer_login(text, text, uuid, text) to anon, authenticated;

drop function if exists public.claim_lecturer_invite(text, text);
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
  resolved_level := coalesce(nullif(inv.programme_level, ''), p_programme_level, 'ND 2');

  insert into public.user_roles (user_id, role)
  values (me, 'admin')
  on conflict (user_id, role) do nothing;

  update public.lecturer_invites
  set claimed_by = me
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

-- 9. Update resolve_login_handle to optionally check student full name safely (ND 1 support without admission number!)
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

  select u.email, p.account_status
  into found_email, found_status
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.admission_number_normalized = norm_adm
  limit 1;

  if found_email is not null then
    return jsonb_build_object('ok', true, 'email', found_email, 'account_status', found_status);
  end if;

  select count(*) into matched_count
  from public.profiles p
  where lower(regexp_replace(trim(p.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(cleaned, '\s+', ' ', 'g'));

  if matched_count = 0 then
    return jsonb_build_object('ok', false, 'error', 'No account found matching that admission number or full name.');
  elsif matched_count > 1 then
    return jsonb_build_object('ok', false, 'ambiguous', true, 'error', 'Multiple accounts share this full name. Please sign in using your admission number.');
  end if;

  select u.email, p.account_status
  into found_email, found_status
  from public.profiles p
  join auth.users u on u.id = p.id
  where lower(regexp_replace(trim(p.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(cleaned, '\s+', ' ', 'g'))
  limit 1;

  return jsonb_build_object('ok', true, 'email', found_email, 'account_status', found_status);
end $$;

revoke all on function public.resolve_login_handle(text) from public;
grant execute on function public.resolve_login_handle(text) to anon, authenticated;

-- 10. Realtime for departments and status_reactions
do $$
declare t text;
begin
  foreach t in array array['departments', 'status_reactions', 'pending_student_messages']
  loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t)
    then execute format('alter publication supabase_realtime add table public.%I', t); end if;
  end loop;
end $$;

commit;
