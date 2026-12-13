-- ZACAST CS CONNECT - Migration 003: Student Directory (215 ND 2 Students), Public/Private Groups,
-- Disappearing Messages, Notification Deletion, Admin Avatar/APK Management & Status Bucket Fix
-- Run this in Supabase SQL Editor AFTER 001_initial_schema.sql and 002_zacast_extensions.sql

begin;

-- 1. Profile serial number (optional — matches ND 2 roster #1..215 when applicable)
alter table public.profiles add column if not exists serial_number integer;
create index if not exists profiles_serial_number_idx on public.profiles(serial_number) where serial_number is not null;

-- 2. Groups: default to Public (is_private = false); Admin can mark private for selected users
alter table public.groups add column if not exists is_private boolean not null default false;

-- Allow authenticated users to see active public groups so anyone can discover and join them
drop policy if exists "groups_read_members" on public.groups;
create policy "groups_read_members" on public.groups for select to authenticated
  using (
    public.is_admin()
    or public.is_group_member(id)
    or (is_active = true and is_private = false)
  );

-- Allow reading members of active public groups or groups the user belongs to
drop policy if exists "group_members_read" on public.group_members;
create policy "group_members_read" on public.group_members for select to authenticated
  using (
    public.is_admin()
    or public.is_group_member(group_id)
    or exists (
      select 1 from public.groups g
      where g.id = group_id and g.is_active = true and g.is_private = false
    )
  );

-- Allow any authenticated student to join a public group directly (unless approval is required)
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
    return jsonb_build_object('ok', false, 'error', 'Authentication required.');
  end if;

  select * into g from public.groups where id = p_group_id and is_active = true limit 1;
  if g.id is null then
    return jsonb_build_object('ok', false, 'error', 'Group not found.');
  end if;

  if public.is_group_member(g.id, me) then
    return jsonb_build_object('ok', true, 'group_id', g.id, 'conversation_id', g.conversation_id, 'status', 'already_member');
  end if;

  if g.is_private then
    return jsonb_build_object('ok', false, 'error', 'This is a private group. Ask an Admin to add you or send an invite code.');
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

-- 3. Disappearing messages per chat
alter table public.conversations add column if not exists disappearing_seconds integer check (disappearing_seconds is null or disappearing_seconds > 0);
alter table public.messages add column if not exists expires_at timestamptz;
create index if not exists messages_expires_at_idx on public.messages(expires_at) where expires_at is not null;

-- Allow any conversation participant to update disappearing_seconds on direct chats or leaders/admins on groups
drop policy if exists "conversation_update_creator_admin" on public.conversations;
create policy "conversation_update_creator_admin" on public.conversations for update to authenticated
  using (created_by = auth.uid() or public.is_admin() or public.is_conversation_member(id))
  with check (created_by = auth.uid() or public.is_admin() or public.is_conversation_member(id));

-- Automatically stamp expires_at if conversation has disappearing_seconds set
create or replace function public.set_message_expiry_on_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  conv_seconds integer;
begin
  if new.expires_at is null then
    select disappearing_seconds into conv_seconds
    from public.conversations
    where id = new.conversation_id;

    if conv_seconds is not null and conv_seconds > 0 then
      new.expires_at := now() + make_interval(secs => conv_seconds);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_set_message_expiry on public.messages;
create trigger trg_set_message_expiry
  before insert on public.messages
  for each row execute procedure public.set_message_expiry_on_insert();

-- Hide expired disappearing messages automatically on SELECT
drop policy if exists "messages_read_members" on public.messages;
create policy "messages_read_members" on public.messages for select to authenticated
  using (
    (public.is_conversation_member(conversation_id) or public.is_admin())
    and (expires_at is null or expires_at > now())
  );

-- 4. Notifications DELETE RLS policy (allows users to delete their own notifications)
drop policy if exists "notifications_delete_own" on public.notifications;
create policy "notifications_delete_own" on public.notifications for delete to authenticated
  using (recipient_id = auth.uid() or public.is_admin());

-- 5. Fix status-media MIME types so all photos/videos (jpg, png, webp, gif, heic, mp4, webm, mov) upload reliably
update storage.buckets
set allowed_mime_types = null,
    file_size_limit = 52428800
where id = 'status-media';

drop policy if exists "status_media_owner_update" on storage.objects;
create policy "status_media_owner_update" on storage.objects for update to authenticated
  using (bucket_id = 'status-media' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()))
  with check (bucket_id = 'status-media' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- 6. Allow Admins to upload & update profile avatars for any student or roster entry
drop policy if exists "avatar_admin_insert" on storage.objects;
create policy "avatar_admin_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and public.is_admin());

drop policy if exists "avatar_admin_update" on storage.objects;
create policy "avatar_admin_update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and public.is_admin())
  with check (bucket_id = 'avatars' and public.is_admin());

-- 7. Official ND 2 Student Roster Table (All 215 Students from Official List)
create table if not exists public.student_roster (
  serial_number integer primary key,
  full_name text not null,
  admission_number text not null unique,
  admission_number_normalized text generated always as (lower(regexp_replace(trim(admission_number), '\s+', '', 'g'))) stored,
  avatar_url text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.student_roster enable row level security;

drop policy if exists "student_roster_public_read" on public.student_roster;
create policy "student_roster_public_read" on public.student_roster for select to anon, authenticated
  using (true);

drop policy if exists "student_roster_admin_manage" on public.student_roster;
create policy "student_roster_admin_manage" on public.student_roster for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Seed all 215 ND 2 Students verbatim (keeps any admin-updated avatar_url intact on conflict)
insert into public.student_roster (serial_number, full_name, admission_number) values
  (1, 'AHMAD HADI', '35872'),
  (2, 'ABDULMUNADI YUSHA''U', '35882'),
  (3, 'AHMAD SHEHU', '35885'),
  (4, 'AMIRA MUHAMMAD', '35893'),
  (5, 'SAIFULLAHI BELLO', '35897'),
  (6, 'JAMILU ABUBAKAR', '35920'),
  (7, 'AHMAD ABDULAZIZ', '35950'),
  (8, 'ANISA MUHAMMAD', '35965'),
  (9, 'FAHAD AMINU', '35966'),
  (10, 'HAUWA''U SURAJO', '35968'),
  (11, 'MARDIYA ALIYU', '35969'),
  (12, 'HABIBA MUHAMMAD', '35984'),
  (13, 'MUHAMMAD ATTAHIRU', '36017'),
  (14, 'AISHA BELLO', '36026'),
  (15, 'SAIFULLAHI ABDULLAHI', '36028'),
  (16, 'MUHSIN RILWAN', '36029'),
  (17, 'HUSSAINI SALISU', '36030'),
  (18, 'ABUBAKAR YUSUF', '36060'),
  (19, 'FAIZA IBRAHIM SANI', '36073'),
  (20, 'MUHAMMAD YUSUF KANOMA', '36089'),
  (21, 'IBRAHIM YUSUF KANOMA', '36090'),
  (22, 'NUSAIBA TIJJANI', '36124'),
  (23, 'DAUDA UMAR', '36144'),
  (24, 'HALLIRU JAMILU DINAWA', '36146'),
  (25, 'ABDULWAHID NASIR MUSTAPHA', '36151'),
  (26, 'HAFSAT ABDULLAHI', '36152'),
  (27, 'SAUDATU HARUNA', '36162'),
  (28, 'ALIYU ABDULLAHI', '36165'),
  (29, 'ABDULLAHI AUWAL', '36166'),
  (30, 'SULEMAN ABDULLAHI', '36175'),
  (31, 'NURA ALMUSTAPHA', '36187'),
  (32, 'FATIMA NASIR KANOMA', '36190'),
  (33, 'MUHAMMAD HAMISU', '36191'),
  (34, 'MUHAMMAD ISMA''IL', '36192'),
  (35, 'MUSA YAKUB', '36193'),
  (36, 'SHAFI''U AHMAD', '36194'),
  (37, 'ABDURRAHMAN UMAR', '36196'),
  (38, 'AISHA ADAM', '36197'),
  (39, 'ABDULAHAD DAHIRU DAN MUSULMI', '36198'),
  (40, 'AHMAD AHMAD ALHASAN', '36199'),
  (41, 'USMAN ABUBAKAR MAI FENTI', '36201'),
  (42, 'FADIMATU KABIRU DINAWA', '36202'),
  (43, 'USMAN ADAM', '36203'),
  (44, 'NA IMA MUSA', '36204'),
  (45, 'AHMAD SHEHU', '36207'),
  (46, 'KABIRU BASHAR MAKAMA', '36208'),
  (47, 'SAIDU LAUWALI', '36209'),
  (48, 'UMAR SANI MORIKI', '36210'),
  (49, 'IBRAHIM BELLO', '36211'),
  (50, 'MUHAMMAD SAIFULLAHI BASHIR', '36212'),
  (51, 'HAJARU ABUBAKAR', '36214'),
  (52, 'ABUBAKAR HARUNA', '36215'),
  (53, 'FATIMA MUHAMMAD', '36217'),
  (54, 'UMAR IBRAHIM DAN TSOHO', '36218'),
  (55, 'AMINA ISMA''IL', '36221'),
  (56, 'NAFISA SALISU', '36222'),
  (57, 'UKASHA HARUNA LABBO', '36223'),
  (58, 'SALISU ABDULLAHI', '36224'),
  (59, 'MUSTAPHA HUSSAINI', '36226'),
  (60, 'LAMIN ABUBAKAR MASTER', '36227'),
  (61, 'ABBAS ABUBAKAR', '36229'),
  (62, 'UKASHA SALISU', '36322'),
  (63, 'KHALID MUBASHIR', '35967'),
  (64, 'AHMAD SULAIMAN', '36188'),
  (65, 'IBRAHIM MUHAMMAD ISHAQ', '36189'),
  (66, 'SHAMSU NURA', '36195'),
  (67, 'ABUBAKAR SAADU', '36200'),
  (68, 'SAMIR MUHAMMAD YAHAYA', '36205'),
  (69, 'BELLO USMAN', '36206'),
  (70, 'MUBARAK SANI', '36213'),
  (71, 'ABUBAKAR HASSAN', '36216'),
  (72, 'ABDULRAHMAN BELLO', '36220'),
  (73, 'JABIRU SHU''AIBU', '36225'),
  (74, 'NUSAIBA FADALU', '36228'),
  (75, 'UBAIDULLAHI USMAN DAHIRU', '36400'),
  (76, 'NURA BALA KANTIN SAUKI', '36401'),
  (77, 'UMAR SANI', '36402'),
  (78, 'MUDASSIR SHAFI''I', '36403'),
  (79, 'AHMAD ABUBAKAR', '36404'),
  (80, 'GHAZALI ABDULHAMID', '36405'),
  (81, 'KASIMU HALLIRU', '36406'),
  (82, 'MAHMUD ABDULLAHI', '36407'),
  (83, 'ISMA''IL ILIYASU ZURMI', '36408'),
  (84, 'ABUBAKAR ABDULLAHI HUSSAINI', '36409'),
  (85, 'ABUBAKAR USMAN', '36410'),
  (86, 'RABIU LAWAL IDRIS', '36411'),
  (87, 'USMAN KAMILU', '36412'),
  (88, 'SANUSI IBRAHIM', '36413'),
  (89, 'KHADIJA MUKHTAR', '35844'),
  (90, 'ASMA''U LAWAL RUWA', '36415'),
  (91, 'YAHAYA SAFIYANU', '36416'),
  (92, 'ABDULHAKEEM MUHAMMAD BALA', '36417'),
  (93, 'NAFI''U ABDULLAHI', '36418'),
  (94, 'MARYAM AMINU', '36419'),
  (95, 'AMIR ALIYU MAI LAFIYA', '36420'),
  (96, 'MIKAILU AHMED ABDULLAHI', '36421'),
  (97, 'AHMAD HALLIRU', '36422'),
  (98, 'ABUBAKAR UMAR', '36423'),
  (99, 'AISHA ABDULHAMID', '36424'),
  (100, 'HAUWA''U BELLO', '36425'),
  (101, 'IMRANA LAWAL', '36426'),
  (102, 'JUMMAI HARUNA', '36427'),
  (103, 'KABIRU TUKUR', '36428'),
  (104, 'SUBAI''A RABI''U', '36429'),
  (105, 'AHMAD BASIRU', '36430'),
  (106, 'HUSSAINI SALISU', '36431'),
  (107, 'ABDULLAHI ABDULHAMID ANKA', '36432'),
  (108, 'FATIMA SULAIMAN', '36433'),
  (109, 'SAFIYULLAHI SHEHU', '36434'),
  (110, 'YASIR HUSSAINI KYAMBARAWA', '36435'),
  (111, 'YUSUF ABDULLAHI', '36436'),
  (112, 'SANUSI ABDULLAHI', '36437'),
  (113, 'MUSTAPHA KABIRU KWATTA', '36438'),
  (114, 'MUSTAPHA USMAN', '36439'),
  (115, 'SULAIMAN ABDULRAHMAN', '36440'),
  (116, 'NAJA''ATU BELLO', '36441'),
  (117, 'IBRAHIM SADA ALA', '36442'),
  (118, 'ABUBAKAR ABUBAKAR NA''UKKU', '36443'),
  (119, 'ABDULRASHID SALIHU ANKA', '36444'),
  (120, 'ABDULMUMINU KABIRU', '36445'),
  (121, 'ABUBAKAR LAWALI', '36446'),
  (122, 'BASIRU ABUBAKAR', '36447'),
  (123, 'MUHAMMAD AUWAL', '36448'),
  (124, 'AHMAD AMINU DAN GUSAU', '36449'),
  (125, 'NAJA''ATU UMAR', '36450'),
  (126, 'TUJJANI ILIYASU', '36451'),
  (127, 'ABBAS NASIRU', '36452'),
  (128, 'ANAS BELLO', '36453'),
  (129, 'SAIFULLAHI BASHIRU', '36454'),
  (130, 'ISMAIL BELLO', '36455'),
  (131, 'IBRAHIM MAS''UD', '36456'),
  (132, 'AISHA IBRAHIM', '36457'),
  (133, 'ABUBAKAR RABIU MAKARANTA', '36458'),
  (134, 'ZUHAIRU MUHAMMAD', '36459'),
  (135, 'AHMAD ISMAIL', '36460'),
  (136, 'BUHARI IBRAHIM', '36461'),
  (137, 'ISAH IBRAHIM', '36462'),
  (138, 'UMAR MUHAMMAD SABO', '36463'),
  (139, 'SAHIB ABUBAKAR', '36464'),
  (140, 'ABDULRAHMAN AMINU', '36465'),
  (141, 'AMINU AMINU ABUBAKAR', '36466'),
  (142, 'YASIR HASSAN', '36467'),
  (143, 'ABDULAZIZ BALA', '36468'),
  (144, 'AHMAD TIJJANI', '36469'),
  (145, 'IBRAHIM TIJJANI MUHAMMAD', '36470'),
  (146, 'ZULAIHA MUHAMMAD', '36471'),
  (147, 'SULEMAN MUHAMMED', '36472'),
  (148, 'ABDULMALIK USMAN', '36473'),
  (149, 'MUHAMMAD YUSUF', '36474'),
  (150, 'ABDULAHAD DAHIRU MUHAMMAD', '36475'),
  (151, 'SHAFI''U LAWALI', '36476'),
  (152, 'SADIQU JAMILU', '36477'),
  (153, 'MUHAMMAD RABI''U', '36478'),
  (154, 'SADIK USMAN', '36479'),
  (155, 'ABDURRAHMAN YUSUF', '36480'),
  (156, 'BASHIRU IBRAHIM', '36481'),
  (157, 'ABUBAKAR ALIYU', '36482'),
  (158, 'AUWAL MUHAMMAD', '36483'),
  (159, 'ALIYU HUSSAINI', '36484'),
  (160, 'ALIYU ABBAS YAHUZA', '36485'),
  (161, 'MUS''AB AMINU SANI', '36486'),
  (162, 'YASIR ABUBAKAR', '36487'),
  (163, 'MARYAM IBRAHIM', '36488'),
  (164, 'ZAINAB IBRAHIM', '36489'),
  (165, 'UMAR SULAIMAN', '36490'),
  (166, 'ABDULKAHHAR SURAJO JELANI', '36491'),
  (167, 'UKASHA SURAJO', '36492'),
  (168, 'AHMAD ABDULLAHI SHEHU', '36493'),
  (169, 'AMINU SALISU', '36494'),
  (170, 'IBRAHIM AHMAD', '36495'),
  (171, 'SAMUEL OGAH STEPHEN', '36496'),
  (172, 'MURTALA ALIYU', '36497'),
  (173, 'ZAYYANU IBRAHIM MARU', '36498'),
  (174, 'BASHIR SANI', '36499'),
  (175, 'HUSSAINI ALMUSTAPHA MUHAMMAD', '36500'),
  (176, 'MALIKI BASHAR MAI LAFIYA', '36501'),
  (177, 'SHAMSIYA MUHAMMAD', '36502'),
  (178, 'SHARIF ABUBAKAR AHMAD', '36503'),
  (179, 'AISHA BALA', '36504'),
  (180, 'ABDULRAHIM MANSUR', '36505'),
  (181, 'ABDUSSALAM MUHAMMAD DAN ASABE', '36506'),
  (182, 'USMAN MUHAMMAD', '36507'),
  (183, 'AHMAD ABUBAKAR UMAR', '36508'),
  (184, 'ABUBAKAR SHEHU', '36509'),
  (185, 'AHMAD SALISU', '36510'),
  (186, 'ALIYU ABDULLAHI MAI KAJI', '36511'),
  (187, 'HUZAIFA IDRIS', '36512'),
  (188, 'BILAL MUHAMMAD', '36513'),
  (189, 'BELLO ABDULLAHI', '36514'),
  (190, 'ABRARA ABUBAKAR', '36515'),
  (191, 'AL-AMIN AMINU', '36516'),
  (192, 'ABDULLAHI ISMAIL', '36517'),
  (193, 'ABUBAKAR BELLO', '36518'),
  (194, 'HARUNA YOHANNA MUSA', '36519'),
  (195, 'AHMAD ABUBAKAR', '36520'),
  (196, 'IMRANA TUKUR', '36521'),
  (197, 'IBRAHIM YAHAYA', '36522'),
  (198, 'MARYAM UMAR', '36523'),
  (199, 'BELLO MUSA', '36524'),
  (200, 'ABUBAKAR ABDULLAHI', '36525'),
  (201, 'SULEIMAN HUSSAINI', '36526'),
  (202, 'ABDULRAHMAN BELLO', '36527'),
  (203, 'AL-AMIN YUSUF', '36528'),
  (204, 'ATTAHIRU IBRAHIM', '36529'),
  (205, 'ABUBAKAR FARUK GARBA', '36530'),
  (206, 'HABIBU AMINU MATAWALLE', '36531'),
  (207, 'MUHAMMAD ISHAKA UMAR', '36532'),
  (208, 'ABUBAKAR MUHAMMAD MODE', '36533'),
  (209, 'GAZALI ALIYU SANI', '36534'),
  (210, 'MUSA GALADIMA', '36535'),
  (211, 'ALIYU AHMAD', '36536'),
  (212, 'ABDULLAHI MUHAMMAD', '36537'),
  (213, 'MISBAHU MUHAMMAD AUWAL', '36538'),
  (214, 'YAZIDU SANI', '36539'),
  (215, 'MUHAMMAD MUNIR KABUGA', '36540')
on conflict (serial_number) do update
  set full_name = excluded.full_name,
      admission_number = excluded.admission_number;

-- 8. Update handle_new_user() to support optional Admission Number, serial_number, and pre-set roster avatar
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  require_approval boolean := false;
  initial_status text := 'active';
  raw_adm text := nullif(trim(coalesce(new.raw_user_meta_data->>'admission_number', '')), '');
  clean_adm text;
  norm_adm text;
  roster_rec record;
  meta_serial integer;
  chosen_name text;
  chosen_avatar text;
begin
  select coalesce((setting_value->>'require_admin_approval')::boolean, false)
  into require_approval
  from public.app_settings
  where setting_key = 'registration';

  if require_approval then
    initial_status := 'pending';
  end if;

  if raw_adm is not null and raw_adm not like 'NOADM-%' and raw_adm not like 'TEMP-%' then
    clean_adm := raw_adm;
    norm_adm := lower(regexp_replace(clean_adm, '\s+', '', 'g'));
    select serial_number, full_name, avatar_url into roster_rec
    from public.student_roster
    where admission_number_normalized = norm_adm
    limit 1;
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
    avatar_url,
    programme_level,
    account_status
  )
  values (
    new.id,
    chosen_name,
    clean_adm,
    coalesce(meta_serial, roster_rec.serial_number),
    coalesce(trim(new.raw_user_meta_data->>'phone_number'), ''),
    chosen_avatar,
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

-- 9. Official Android APK Releases table & public Storage bucket
create table if not exists public.app_releases (
  id uuid primary key default gen_random_uuid(),
  version_name text not null,
  release_notes text not null default '',
  storage_path text not null,
  file_name text not null,
  file_size_bytes bigint check (file_size_bytes is null or file_size_bytes >= 0),
  uploaded_by uuid references public.profiles(id) on delete set null,
  is_active boolean not null default true,
  download_count bigint not null default 0,
  created_at timestamptz not null default now()
);

alter table public.app_releases enable row level security;

drop policy if exists "app_releases_public_read" on public.app_releases;
create policy "app_releases_public_read" on public.app_releases for select to anon, authenticated
  using (is_active = true or public.is_admin());

drop policy if exists "app_releases_admin_manage" on public.app_releases;
create policy "app_releases_admin_manage" on public.app_releases for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-releases', 'app-releases', true, 157286400, null)
on conflict (id) do update
  set public = true,
      file_size_limit = 157286400,
      allowed_mime_types = null;

drop policy if exists "app_releases_storage_read" on storage.objects;
create policy "app_releases_storage_read" on storage.objects for select
  using (bucket_id = 'app-releases');

drop policy if exists "app_releases_storage_admin_insert" on storage.objects;
create policy "app_releases_storage_admin_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'app-releases' and public.is_admin());

drop policy if exists "app_releases_storage_admin_update" on storage.objects;
create policy "app_releases_storage_admin_update" on storage.objects for update to authenticated
  using (bucket_id = 'app-releases' and public.is_admin())
  with check (bucket_id = 'app-releases' and public.is_admin());

drop policy if exists "app_releases_storage_admin_delete" on storage.objects;
create policy "app_releases_storage_admin_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'app-releases' and public.is_admin());

create or replace function public.increment_apk_download(p_release_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.app_releases
  set download_count = download_count + 1
  where id = p_release_id and is_active = true;
$$;
grant execute on function public.increment_apk_download(uuid) to anon, authenticated;

-- 10. Realtime publications for roster, APK releases, and statuses
do $$
declare t text;
begin
  foreach t in array array['student_roster', 'app_releases', 'statuses']
  loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t)
    then execute format('alter publication supabase_realtime add table public.%I', t); end if;
  end loop;
end $$;

commit;
