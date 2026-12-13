-- ============================================================
-- ZACAST CS CONNECT - Migration 004:
-- 1. Fix infinite recursion in statuses / status_allowed_viewers / status_views / status_reactions RLS
-- 2. Super Admin full user deletion RPC (allows student re-registration)
-- 3. Dedicated Lecturer Portal (lecturer_invites, access codes, courses_taught, auto-admin role, code-based password reset)
-- 4. Admin / Lecturer full group visibility & messaging access
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- 1. Lecturer & email profile columns
alter table public.profiles
  add column if not exists email text,
  add column if not exists is_lecturer boolean not null default false,
  add column if not exists courses_taught text[] not null default '{}',
  add column if not exists staff_code text;

create index if not exists profiles_is_lecturer_idx on public.profiles (is_lecturer) where is_lecturer = true;

create or replace function public.protect_profile_admin_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then
    new.is_verified := old.is_verified;
    new.account_status := old.account_status;
    new.is_lecturer := old.is_lecturer;
    new.staff_code := old.staff_code;
  end if;
  return new;
end;
$$;

-- 2. SECURITY DEFINER helpers to completely eliminate RLS recursion on statuses
create or replace function public.is_status_owner(p_status_id uuid, p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.statuses s
    where s.id = p_status_id and s.user_id = p_uid
  );
$$;

create or replace function public.is_status_allowed_viewer(p_status_id uuid, p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.status_allowed_viewers sav
    where sav.status_id = p_status_id and sav.viewer_id = p_uid
  );
$$;

create or replace function public.is_blocked_between(p_user_a uuid, p_user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.blocked_users b
    where (b.blocker_id = p_user_a and b.blocked_id = p_user_b)
       or (b.blocker_id = p_user_b and b.blocked_id = p_user_a)
  );
$$;

create or replace function public.has_direct_chat_with(p_user_a uuid, p_user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.conversations c
    join public.conversation_members a on a.conversation_id = c.id
    join public.conversation_members b on b.conversation_id = c.id
    where c.conversation_type = 'direct'
      and a.user_id = p_user_a
      and b.user_id = p_user_b
  );
$$;

grant execute on function public.is_status_owner(uuid, uuid) to authenticated;
grant execute on function public.is_status_allowed_viewer(uuid, uuid) to authenticated;
grant execute on function public.is_blocked_between(uuid, uuid) to authenticated;
grant execute on function public.has_direct_chat_with(uuid, uuid) to authenticated;

-- Rebuild status policies without ANY circular RLS evaluation
drop policy if exists "statuses_read_visible" on public.statuses;
create policy "statuses_read_visible" on public.statuses
  for select to authenticated
  using (
    expires_at > now()
    and not public.is_blocked_between(auth.uid(), statuses.user_id)
    and (
      user_id = auth.uid()
      or public.is_admin(auth.uid())
      or privacy = 'everyone'
      or (privacy = 'contacts' and public.has_direct_chat_with(auth.uid(), statuses.user_id))
      or (privacy = 'selected' and public.is_status_allowed_viewer(statuses.id, auth.uid()))
    )
  );

drop policy if exists "statuses_insert_own" on public.statuses;
create policy "statuses_insert_own" on public.statuses
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "statuses_update_own" on public.statuses;
create policy "statuses_update_own" on public.statuses
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin(auth.uid()))
  with check (user_id = auth.uid() or public.is_admin(auth.uid()));

drop policy if exists "statuses_delete_own" on public.statuses;
create policy "statuses_delete_own" on public.statuses
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin(auth.uid()));

drop policy if exists "status_allowed_owner_manage" on public.status_allowed_viewers;
drop policy if exists "status_allowed_viewer_read" on public.status_allowed_viewers;
create policy "status_allowed_owner_manage" on public.status_allowed_viewers
  for all to authenticated
  using (public.is_status_owner(status_id, auth.uid()))
  with check (public.is_status_owner(status_id, auth.uid()));

create policy "status_allowed_viewer_read" on public.status_allowed_viewers
  for select to authenticated
  using (viewer_id = auth.uid() or public.is_status_owner(status_id, auth.uid()));

drop policy if exists "status_views_read_related" on public.status_views;
create policy "status_views_read_related" on public.status_views
  for select to authenticated
  using (viewer_id = auth.uid() or public.is_status_owner(status_id, auth.uid()) or public.is_admin(auth.uid()));

drop policy if exists "status_views_insert_self" on public.status_views;
create policy "status_views_insert_self" on public.status_views
  for insert to authenticated
  with check (viewer_id = auth.uid());

drop policy if exists "status_reactions_read_related" on public.status_reactions;
create policy "status_reactions_read_related" on public.status_reactions
  for select to authenticated
  using (user_id = auth.uid() or public.is_status_owner(status_id, auth.uid()) or public.is_admin(auth.uid()));

drop policy if exists "status_reactions_manage_own" on public.status_reactions;
create policy "status_reactions_manage_own" on public.status_reactions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 3. Ensure Admins & Lecturers can access, moderate, and message inside ALL groups (public & private)
drop policy if exists "messages_send_member" on public.messages;
create policy "messages_send_member" on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (public.is_conversation_member(conversation_id) or public.is_admin(auth.uid()))
  );

drop policy if exists "attachments_read_members" on public.message_attachments;
create policy "attachments_read_members" on public.message_attachments
  for select to authenticated
  using (
    public.is_admin(auth.uid())
    or exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_conversation_member(m.conversation_id)
    )
  );

drop policy if exists "reactions_read_members" on public.message_reactions;
create policy "reactions_read_members" on public.message_reactions
  for select to authenticated
  using (
    public.is_admin(auth.uid())
    or exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_conversation_member(m.conversation_id)
    )
  );

drop policy if exists "groups_read_members" on public.groups;
create policy "groups_read_members" on public.groups
  for select to authenticated
  using (
    public.is_admin(auth.uid())
    or public.is_group_member(id)
    or (is_active = true and is_private = false)
  );

-- 4. Lecturer Invites & Access Codes table
create table if not exists public.lecturer_invites (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  staff_code text not null,
  email text,
  courses_taught text[] not null default '{}',
  claimed_by uuid references auth.users(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists lecturer_invites_code_unique
  on public.lecturer_invites (upper(trim(staff_code)));

drop trigger if exists lecturer_invites_updated_at on public.lecturer_invites;
create trigger lecturer_invites_updated_at
  before update on public.lecturer_invites
  for each row execute procedure public.set_updated_at();

alter table public.lecturer_invites enable row level security;

drop policy if exists "lecturer_invites_super_admin_all" on public.lecturer_invites;
create policy "lecturer_invites_super_admin_all" on public.lecturer_invites
  for all to authenticated
  using (public.is_super_admin(auth.uid()))
  with check (public.is_super_admin(auth.uid()));

-- 5. Verify Lecturer Login (used by anon/authenticated on Lecturer Portal before & after claim)
create or replace function public.verify_lecturer_login(p_name text, p_code text)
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

  if inv.claimed_by is not null then
    select u.email into found_email from auth.users u where u.id = inv.claimed_by limit 1;
  end if;

  return jsonb_build_object(
    'ok', true,
    'claimed', (inv.claimed_by is not null and found_email is not null),
    'auth_email', found_email,
    'lecturer_name', inv.full_name,
    'staff_code', inv.staff_code,
    'email', inv.email,
    'courses_taught', to_jsonb(coalesce(inv.courses_taught, '{}'::text[]))
  );
end;
$$;

grant execute on function public.verify_lecturer_login(text, text) to anon, authenticated;

-- 6. Claim Lecturer Invite after SignUp -> auto-assigns Admin role & courses
create or replace function public.claim_lecturer_invite(p_name text, p_code text)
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

  insert into public.user_roles (user_id, role)
  values (me, 'admin')
  on conflict (user_id, role) do nothing;

  update public.lecturer_invites
  set claimed_by = me
  where id = inv.id;

  update public.profiles
  set
    full_name = inv.full_name,
    programme_level = 'Lecturer · CS Department',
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
    'courses_taught', to_jsonb(coalesce(inv.courses_taught, '{}'::text[]))
  );
end;
$$;

grant execute on function public.claim_lecturer_invite(text, text) to authenticated;

-- 7. Lecturer Forgot Password using Name + Staff Code (securely updates auth.users encrypted_password)
create or replace function public.reset_lecturer_password_by_code(
  p_name text,
  p_code text,
  p_new_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  cleaned_name text := lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  cleaned_code text := upper(regexp_replace(trim(coalesce(p_code, '')), '\s+', '', 'g'));
  inv record;
  found_email text;
begin
  if length(coalesce(p_new_password, '')) < 8 then
    return jsonb_build_object('ok', false, 'error', 'New password must be at least 8 characters.');
  end if;

  select *
  into inv
  from public.lecturer_invites li
  where upper(regexp_replace(trim(li.staff_code), '\s+', '', 'g')) = cleaned_code
    and lower(regexp_replace(trim(li.full_name), '\s+', ' ', 'g')) = cleaned_name
    and li.is_active = true
  limit 1;

  if not found or inv.claimed_by is null then
    return jsonb_build_object('ok', false, 'error', 'No active claimed lecturer account matches that name and code.');
  end if;

  update auth.users
  set
    encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
    updated_at = now()
  where id = inv.claimed_by
  returning email into found_email;

  if found_email is null then
    return jsonb_build_object('ok', false, 'error', 'Linked auth user could not be found.');
  end if;

  return jsonb_build_object('ok', true, 'auth_email', found_email);
end;
$$;

grant execute on function public.reset_lecturer_password_by_code(text, text, text) to anon, authenticated;

-- 8. Super Admin Permanent Account Deletion RPC (lets deleted student recreate their account cleanly)
create or replace function public.super_admin_delete_user(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor uuid := auth.uid();
  target_profile record;
  target_is_super boolean;
begin
  if actor is null or not public.is_super_admin(actor) then
    return jsonb_build_object('ok', false, 'error', 'Only the Super Admin can delete user accounts.');
  end if;

  if p_target_user_id is null or p_target_user_id = actor then
    return jsonb_build_object('ok', false, 'error', 'You cannot delete your own Super Admin account.');
  end if;

  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = p_target_user_id and ur.role = 'super_admin'
  ) into target_is_super;

  if target_is_super then
    return jsonb_build_object('ok', false, 'error', 'Cannot delete another Super Admin account.');
  end if;

  select id, full_name, admission_number
  into target_profile
  from public.profiles
  where id = p_target_user_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Target user account does not exist.');
  end if;

  -- Preserve audit log record (uses existing `details` column)
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (
    actor,
    'delete_user_account',
    'profile',
    p_target_user_id::text,
    jsonb_build_object(
      'full_name', target_profile.full_name,
      'admission_number', target_profile.admission_number
    )
  );

  -- Release any lecturer invite claim if present
  update public.lecturer_invites set claimed_by = null where claimed_by = p_target_user_id;

  -- Delete auth user (cascades cleanly to profiles and user_roles)
  delete from auth.users where id = p_target_user_id;

  return jsonb_build_object(
    'ok', true,
    'deleted_name', target_profile.full_name,
    'deleted_admission_number', target_profile.admission_number
  );
end;
$$;

grant execute on function public.super_admin_delete_user(uuid) to authenticated;

-- 9. Update handle_new_user to preserve student_roster auto-fill & support lecturer metadata safely
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  require_approval boolean := false;
  initial_status text := 'active';
  raw_adm text := nullif(trim(coalesce(new.raw_user_meta_data->>'admission_number', '')), '');
  clean_adm text;
  norm_adm text;
  roster_rec record;
  meta_serial integer;
  is_lec boolean := coalesce((new.raw_user_meta_data->>'is_lecturer')::boolean, false);
  chosen_name text;
  chosen_avatar text;
  raw_email text := nullif(trim(coalesce(new.raw_user_meta_data->>'contact_email', '')), '');
begin
  select coalesce((setting_value->>'require_admin_approval')::boolean, false)
  into require_approval
  from public.app_settings
  where setting_key = 'registration';

  if require_approval and not is_lec then
    initial_status := 'pending';
  end if;

  if raw_adm is not null and raw_adm not like 'NOADM-%' and raw_adm not like 'TEMP-%' then
    clean_adm := raw_adm;
    norm_adm := lower(regexp_replace(clean_adm, '\s+', '', 'g'));
    select serial_number, full_name, avatar_url into roster_rec
    from public.student_roster
    where admission_number_normalized = norm_adm
    limit 1;
  elsif is_lec then
    clean_adm := 'LEC-' || upper(substr(replace(new.id::text, '-', ''), 1, 6));
  else
    clean_adm := 'NOADM-' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;

  begin
    meta_serial := nullif(trim(coalesce(new.raw_user_meta_data->>'serial_number', '')), '')::integer;
  exception when others then
    meta_serial := null;
  end;

  chosen_name := coalesce(
    nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
    roster_rec.full_name,
    'New User'
  );
  chosen_avatar := coalesce(
    nullif(trim(new.raw_user_meta_data->>'avatar_url'), ''),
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
    programme_level,
    account_status,
    is_lecturer
  )
  values (
    new.id,
    chosen_name,
    clean_adm,
    coalesce(meta_serial, roster_rec.serial_number),
    coalesce(trim(new.raw_user_meta_data->>'phone_number'), ''),
    raw_email,
    chosen_avatar,
    case
      when is_lec then 'Lecturer · CS Department'
      else coalesce(nullif(trim(new.raw_user_meta_data->>'programme_level'), ''), 'ND 2')
    end,
    initial_status,
    is_lec
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'user')
  on conflict (user_id, role) do nothing;

  insert into public.user_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;
