-- ============================================================
-- ZACAST STUDENT CONNECT - Migration 007:
-- Fix "Database error saving new user" & PL/pgSQL unassigned record errors
-- Root Cause:
--   1. In handle_new_user(), `roster_rec record;` was only assigned when a student
--      provided an Admission Number, yet `roster_rec.full_name`, `roster_rec.avatar_url`,
--      and `roster_rec.serial_number` were read unconditionally afterward — throwing:
--      `ERROR: record "roster_rec" is not assigned yet` whenever Admission Number
--      was left blank, for ND 1/non-roster students, or for first-time Lecturers.
--   2. Several PL/pgSQL functions checked `if rec.id is null` or accessed record fields
--      after a 0-row SELECT INTO (which leaves a RECORD variable unassigned in PostgreSQL).
-- ============================================================

begin;

-- 1. Rock-Solid handle_new_user() — works with blank Admission Number, ND 1, ND 2, non-roster, and Lecturers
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
      select d.id, d.name into meta_dept_id, meta_dept_name
      from public.departments d
      where d.id = meta_dept_id
      limit 1;
      if not found then
        meta_dept_id := null;
      end if;
    end if;
  exception when others then
    meta_dept_id := null;
  end;

  if meta_dept_id is null and meta_dept_name is not null then
    begin
      select d.id, d.name into meta_dept_id, meta_dept_name
      from public.departments d
      where lower(trim(d.name)) = lower(meta_dept_name)
      limit 1;
    exception when others then
      meta_dept_id := null;
    end;
  end if;

  if meta_dept_id is null then
    begin
      select d.id, d.name into fallback_dept_id, fallback_dept_name
      from public.departments d
      order by (d.name = 'Computer Science') desc, d.created_at asc
      limit 1;
      meta_dept_id := fallback_dept_id;
      meta_dept_name := coalesce(meta_dept_name, fallback_dept_name, 'Computer Science');
    exception when others then
      meta_dept_id := null;
      meta_dept_name := coalesce(meta_dept_name, 'Computer Science');
    end;
  end if;

  normalized_level := case
    when meta_level in ('ND 1', 'ND 2') then meta_level
    else 'ND 2'
  end;

  if is_lec then
    clean_adm := 'LEC-' || upper(substr(replace(new.id::text, '-', ''), 1, 10));
  elsif raw_adm is not null and raw_adm not ilike 'NOADM-%' and raw_adm not ilike 'TEMP-%' and raw_adm not ilike 'LEC-%' then
    norm_adm := lower(regexp_replace(raw_adm, '\s+', '', 'g'));
    select p.id into existing_adm_id
    from public.profiles p
    where p.admission_number_normalized = norm_adm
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

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. Fix update_my_admission_number for ND 1 & non-roster students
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
    select sr.serial_number into roster_serial
    from public.student_roster sr
    where sr.admission_number_normalized = norm_adm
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

-- 3. Fix enforce_group_announcement_posting trigger so 1-on-1 direct chats never hit unassigned record error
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

-- 4. Fix get_or_create_direct_conversation, join_public_group, join_group_by_invite_code,
--    send_message_to_student_handle, enroll_scope_in_group, and set_group_admin_role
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

create or replace function public.send_message_to_student_handle(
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
  me_dept_id uuid := null;
  me_level text := null;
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

  select department_id, programme_level into me_dept_id, me_level from public.profiles where id = me limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Your profile is not ready yet. Please refresh and try again.');
  end if;

  if public.is_super_admin(me) then
    eff_dept_id := coalesce(p_department_id, me_dept_id);
    eff_level := coalesce(nullif(trim(p_programme_level), ''), me_level, 'ND 2');
  else
    eff_dept_id := me_dept_id;
    eff_level := coalesce(nullif(trim(me_level), ''), 'ND 2');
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
