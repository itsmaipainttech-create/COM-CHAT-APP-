-- ZACAST CS CONNECT - Supabase database schema
-- Run in Supabase Dashboard > SQL Editor.
-- This creates database tables, RLS policies, storage buckets and Realtime setup.
-- It does not build the APK/PWA or implement push delivery/Edge Functions.

begin;
create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path=public as $$
begin new.updated_at=now(); return new; end $$;

create table if not exists public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 full_name text not null,
 admission_number text not null,
 admission_number_normalized text generated always as
  (lower(regexp_replace(trim(admission_number),'\s+','','g'))) stored,
 phone_number text not null,
 avatar_url text,
 about text not null default '',
 department text not null default 'Computer Science',
 programme_level text,
 is_verified boolean not null default false,
 account_status text not null default 'active'
  check(account_status in ('active','pending','suspended')),
 is_online boolean not null default false,
 last_seen_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(admission_number_normalized)
);
create index if not exists profiles_name_idx on public.profiles(lower(full_name));
create index if not exists profiles_phone_idx on public.profiles(phone_number);

create table if not exists public.user_roles (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 role text not null check(role in ('super_admin','admin','user')),
 granted_by uuid references public.profiles(id) on delete set null,
 created_at timestamptz not null default now(),
 unique(user_id,role)
);

create or replace function public.has_role(uid uuid, wanted text)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.user_roles where user_id=uid and role=wanted);
$$;
create or replace function public.is_admin(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
 select public.has_role(uid,'super_admin') or public.has_role(uid,'admin');
$$;
create or replace function public.is_super_admin(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
 select public.has_role(uid,'super_admin');
$$;

create table if not exists public.devices (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 device_name text,
 platform text not null default 'unknown' check(platform in ('android','ios','web','desktop','unknown')),
 app_type text not null default 'pwa' check(app_type in ('pwa','native')),
 push_token text,
 last_active_at timestamptz not null default now(),
 created_at timestamptz not null default now()
);
create table if not exists public.push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 endpoint text not null unique, p256dh text not null, auth_secret text not null,
 user_agent text, is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.conversations (
 id uuid primary key default gen_random_uuid(),
 conversation_type text not null check(conversation_type in ('direct','group')),
 title text, avatar_url text,
 created_by uuid references public.profiles(id) on delete set null,
 last_message_id uuid, last_message_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.conversation_members (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 member_role text not null default 'member' check(member_role in ('member','moderator','owner')),
 joined_at timestamptz not null default now(), muted_until timestamptz,
 is_archived boolean not null default false, is_pinned boolean not null default false,
 cleared_at timestamptz, unique(conversation_id,user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members(user_id,conversation_id);

create or replace function public.is_conversation_member(cid uuid, uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.conversation_members
               where conversation_id=cid and user_id=uid);
$$;

create table if not exists public.groups (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid unique references public.conversations(id) on delete set null,
 name text not null, description text not null default '', avatar_url text,
 created_by uuid references public.profiles(id) on delete set null,
 join_approval_required boolean not null default false,
 invite_code text unique default encode(gen_random_bytes(12),'hex'),
 is_announcement_group boolean not null default false,
 is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.group_members (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null references public.groups(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 group_role text not null default 'member' check(group_role in ('leader','member')),
 added_by uuid references public.profiles(id) on delete set null,
 joined_at timestamptz not null default now(), muted_until timestamptz,
 unique(group_id,user_id)
);
create index if not exists group_members_user_idx on public.group_members(user_id,group_id);
create or replace function public.is_group_member(gid uuid, uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.group_members where group_id=gid and user_id=uid);
$$;
create or replace function public.is_group_leader(gid uuid, uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
 select public.is_admin(uid) or exists(
  select 1 from public.group_members where group_id=gid and user_id=uid and group_role='leader');
$$;
create table if not exists public.group_invites (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null references public.groups(id) on delete cascade,
 invite_code text not null unique default encode(gen_random_bytes(16),'hex'),
 created_by uuid references public.profiles(id) on delete set null,
 expires_at timestamptz, max_uses integer, use_count integer not null default 0,
 is_active boolean not null default true, created_at timestamptz not null default now()
);

create table if not exists public.messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 sender_id uuid not null references public.profiles(id) on delete cascade,
 message_type text not null default 'text'
  check(message_type in ('text','image','video','audio','voice','document','location','system')),
 body text, reply_to_message_id uuid references public.messages(id) on delete set null,
 forwarded_from_message_id uuid references public.messages(id) on delete set null,
 is_edited boolean not null default false, edited_at timestamptz,
 is_deleted_for_everyone boolean not null default false, deleted_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists messages_chat_time_idx on public.messages(conversation_id,created_at desc);
alter table public.conversations drop constraint if exists conversations_last_message_id_fkey;
alter table public.conversations add constraint conversations_last_message_id_fkey
 foreign key(last_message_id) references public.messages(id) on delete set null;
create table if not exists public.message_attachments (
 id uuid primary key default gen_random_uuid(),
 message_id uuid not null references public.messages(id) on delete cascade,
 uploaded_by uuid not null references public.profiles(id) on delete cascade,
 storage_path text not null, file_name text not null, mime_type text,
 file_size_bytes bigint check(file_size_bytes is null or file_size_bytes>=0),
 created_at timestamptz not null default now()
);
create table if not exists public.message_reactions (
 id uuid primary key default gen_random_uuid(),
 message_id uuid not null references public.messages(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 reaction text not null, created_at timestamptz not null default now(),
 unique(message_id,user_id,reaction)
);
create table if not exists public.message_receipts (
 id uuid primary key default gen_random_uuid(),
 message_id uuid not null references public.messages(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 delivered_at timestamptz, read_at timestamptz, unique(message_id,user_id)
);

create table if not exists public.statuses (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 status_type text not null default 'text' check(status_type in ('text','image','video')),
 text_content text, storage_path text, caption text, background_color text,
 privacy text not null default 'everyone' check(privacy in ('everyone','contacts','selected')),
 expires_at timestamptz not null default(now()+interval '24 hours'),
 created_at timestamptz not null default now()
);
create index if not exists statuses_expiry_idx on public.statuses(expires_at desc);
create table if not exists public.status_views (
 id uuid primary key default gen_random_uuid(),
 status_id uuid not null references public.statuses(id) on delete cascade,
 viewer_id uuid not null references public.profiles(id) on delete cascade,
 viewed_at timestamptz not null default now(), unique(status_id,viewer_id)
);
create table if not exists public.status_reactions (
 id uuid primary key default gen_random_uuid(),
 status_id uuid not null references public.statuses(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 reaction text not null, created_at timestamptz not null default now(),
 unique(status_id,user_id)
);

create table if not exists public.communities (
 id uuid primary key default gen_random_uuid(), name text not null,
 description text not null default '', avatar_url text,
 created_by uuid references public.profiles(id) on delete set null,
 is_active boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists public.community_members (
 id uuid primary key default gen_random_uuid(),
 community_id uuid not null references public.communities(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 member_role text not null default 'member' check(member_role in ('admin','member')),
 joined_at timestamptz not null default now(), unique(community_id,user_id)
);
create table if not exists public.community_groups (
 community_id uuid not null references public.communities(id) on delete cascade,
 group_id uuid not null references public.groups(id) on delete cascade,
 added_at timestamptz not null default now(), primary key(community_id,group_id)
);

create table if not exists public.document_categories (
 id uuid primary key default gen_random_uuid(), name text not null unique,
 description text not null default '', created_at timestamptz not null default now()
);
create table if not exists public.documents (
 id uuid primary key default gen_random_uuid(), title text not null,
 description text not null default '',
 category_id uuid references public.document_categories(id) on delete set null,
 storage_path text not null, original_file_name text not null, mime_type text,
 file_size_bytes bigint check(file_size_bytes is null or file_size_bytes>=0),
 uploaded_by uuid references public.profiles(id) on delete set null,
 is_published boolean not null default true, is_pinned boolean not null default false,
 download_count bigint not null default 0,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists documents_published_idx on public.documents(is_published,created_at desc);

create table if not exists public.notifications (
 id uuid primary key default gen_random_uuid(),
 recipient_id uuid not null references public.profiles(id) on delete cascade,
 actor_id uuid references public.profiles(id) on delete set null,
 notification_type text not null check(notification_type in
  ('message','group_message','mention','reaction','reply','status','document','group_invite','announcement','call','system')),
 title text not null, body text not null default '',
 entity_type text, entity_id uuid, is_read boolean not null default false,
 read_at timestamptz, push_sent_at timestamptz, created_at timestamptz not null default now()
);
create index if not exists notifications_recipient_idx on public.notifications(recipient_id,created_at desc);

create table if not exists public.calls (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid references public.conversations(id) on delete set null,
 caller_id uuid not null references public.profiles(id) on delete cascade,
 callee_id uuid references public.profiles(id) on delete cascade,
 call_type text not null check(call_type in ('voice','video')),
 call_status text not null default 'initiated'
  check(call_status in ('initiated','ringing','accepted','rejected','missed','ended','failed')),
 started_at timestamptz, ended_at timestamptz, provider_call_id text,
 created_at timestamptz not null default now()
);
create table if not exists public.blocked_users (
 id uuid primary key default gen_random_uuid(),
 blocker_id uuid not null references public.profiles(id) on delete cascade,
 blocked_id uuid not null references public.profiles(id) on delete cascade,
 created_at timestamptz not null default now(),
 unique(blocker_id,blocked_id), check(blocker_id<>blocked_id)
);
create table if not exists public.reports (
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null references public.profiles(id) on delete cascade,
 reported_user_id uuid references public.profiles(id) on delete set null,
 message_id uuid references public.messages(id) on delete set null,
 group_id uuid references public.groups(id) on delete set null,
 reason text not null, details text not null default '',
 report_status text not null default 'open' check(report_status in ('open','reviewing','resolved','dismissed')),
 reviewed_by uuid references public.profiles(id) on delete set null,
 reviewed_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.app_settings (
 setting_key text primary key, setting_value jsonb not null default '{}'::jsonb,
 updated_by uuid references public.profiles(id) on delete set null,
 updated_at timestamptz not null default now()
);

-- Create profile and ordinary-user role automatically at Auth signup.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into public.profiles(id,full_name,admission_number,phone_number)
 values(new.id,
  coalesce(new.raw_user_meta_data->>'full_name','New User'),
  coalesce(new.raw_user_meta_data->>'admission_number','TEMP-'||replace(new.id::text,'-','')),
  coalesce(new.raw_user_meta_data->>'phone_number',''))
 on conflict(id) do nothing;
 insert into public.user_roles(user_id,role) values(new.id,'user')
 on conflict(user_id,role) do nothing;
 return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- updated_at triggers
drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before update on public.profiles for each row execute procedure public.set_updated_at();
drop trigger if exists conversations_updated_at on public.conversations;
create trigger conversations_updated_at before update on public.conversations for each row execute procedure public.set_updated_at();
drop trigger if exists groups_updated_at on public.groups;
create trigger groups_updated_at before update on public.groups for each row execute procedure public.set_updated_at();
drop trigger if exists documents_updated_at on public.documents;
create trigger documents_updated_at before update on public.documents for each row execute procedure public.set_updated_at();
drop trigger if exists push_subscriptions_updated_at on public.push_subscriptions;
create trigger push_subscriptions_updated_at before update on public.push_subscriptions for each row execute procedure public.set_updated_at();

-- Enable RLS
do $$
declare t text;
begin
 foreach t in array array[
 'profiles','user_roles','devices','push_subscriptions','conversations','conversation_members',
 'groups','group_members','group_invites','messages','message_attachments','message_reactions',
 'message_receipts','statuses','status_views','status_reactions','communities','community_members',
 'community_groups','document_categories','documents','notifications','calls','blocked_users','reports','app_settings'
 ] loop execute format('alter table public.%I enable row level security',t); end loop;
end $$;

-- Profiles
create policy "profile_read_signed_in" on public.profiles for select to authenticated
 using(account_status='active' or id=auth.uid() or public.is_admin());
-- Prevent ordinary users from changing verification or account status.
create or replace function public.protect_profile_admin_fields()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin(auth.uid()) then
  new.is_verified := old.is_verified;
  new.account_status := old.account_status;
 end if;
 return new;
end $$;
drop trigger if exists protect_profile_admin_fields_trigger on public.profiles;
create trigger protect_profile_admin_fields_trigger before update on public.profiles
for each row execute procedure public.protect_profile_admin_fields();

create policy "profile_update_self_or_admin" on public.profiles for update to authenticated
 using(id=auth.uid() or public.is_admin())
 with check(id=auth.uid() or public.is_admin());

-- Role changes: only super admin. New users get their ordinary role through signup trigger.
create policy "roles_read_self_admin" on public.user_roles for select to authenticated
 using(user_id=auth.uid() or public.is_admin());
create policy "roles_manage_superadmin" on public.user_roles for all to authenticated
 using(public.is_super_admin()) with check(public.is_super_admin());

-- Devices and push subscriptions
create policy "devices_owner_manage" on public.devices for all to authenticated
 using(user_id=auth.uid() or public.is_admin()) with check(user_id=auth.uid() or public.is_admin());
create policy "push_owner_manage" on public.push_subscriptions for all to authenticated
 using(user_id=auth.uid() or public.is_admin()) with check(user_id=auth.uid() or public.is_admin());

-- Conversations and participants
create policy "conversation_member_read" on public.conversations for select to authenticated
 using(public.is_conversation_member(id) or public.is_admin());
create policy "conversation_create_self" on public.conversations for insert to authenticated
 with check(created_by=auth.uid());
create policy "conversation_update_creator_admin" on public.conversations for update to authenticated
 using(created_by=auth.uid() or public.is_admin()) with check(created_by=auth.uid() or public.is_admin());
create policy "conversation_members_read" on public.conversation_members for select to authenticated
 using(public.is_conversation_member(conversation_id) or public.is_admin());
create policy "conversation_members_add" on public.conversation_members for insert to authenticated
 with check(user_id=auth.uid() or public.is_admin() or exists(
  select 1 from public.conversations c where c.id=conversation_id and c.created_by=auth.uid()));
create policy "conversation_members_update" on public.conversation_members for update to authenticated
 using(user_id=auth.uid() or public.is_admin()) with check(user_id=auth.uid() or public.is_admin());
create policy "conversation_members_remove" on public.conversation_members for delete to authenticated
 using(user_id=auth.uid() or public.is_admin());

-- Groups: admins create; admins and selected leaders manage members/settings.
create policy "groups_read_members" on public.groups for select to authenticated
 using(public.is_admin() or public.is_group_member(id));
create policy "groups_create_admin" on public.groups for insert to authenticated
 with check(public.is_admin() and created_by=auth.uid());
create policy "groups_update_admin_leader" on public.groups for update to authenticated
 using(public.is_group_leader(id)) with check(public.is_group_leader(id));
create policy "groups_delete_admin" on public.groups for delete to authenticated using(public.is_admin());
create policy "group_members_read" on public.group_members for select to authenticated
 using(public.is_admin() or public.is_group_member(group_id));
create policy "group_members_manage_leader" on public.group_members for all to authenticated
 using(public.is_group_leader(group_id)) with check(public.is_group_leader(group_id));
create policy "group_invites_read_members" on public.group_invites for select to authenticated
 using(public.is_group_member(group_id) or public.is_admin());
create policy "group_invites_manage_leaders" on public.group_invites for all to authenticated
 using(public.is_group_leader(group_id)) with check(public.is_group_leader(group_id));

-- Messages
create policy "messages_read_members" on public.messages for select to authenticated
 using(public.is_conversation_member(conversation_id) or public.is_admin());
create policy "messages_send_member" on public.messages for insert to authenticated
 with check(sender_id=auth.uid() and public.is_conversation_member(conversation_id));
create policy "messages_update_sender_admin" on public.messages for update to authenticated
 using(sender_id=auth.uid() or public.is_admin()) with check(sender_id=auth.uid() or public.is_admin());
create policy "messages_delete_sender_admin" on public.messages for delete to authenticated
 using(sender_id=auth.uid() or public.is_admin());
create policy "attachments_read_members" on public.message_attachments for select to authenticated
 using(exists(select 1 from public.messages m where m.id=message_id and public.is_conversation_member(m.conversation_id)));
create policy "attachments_insert_own" on public.message_attachments for insert to authenticated
 with check(uploaded_by=auth.uid() and exists(select 1 from public.messages m where m.id=message_id and m.sender_id=auth.uid()));
create policy "reactions_read_members" on public.message_reactions for select to authenticated
 using(exists(select 1 from public.messages m where m.id=message_id and public.is_conversation_member(m.conversation_id)));
create policy "reactions_manage_own" on public.message_reactions for all to authenticated
 using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy "receipts_read_related" on public.message_receipts for select to authenticated
 using(user_id=auth.uid() or exists(select 1 from public.messages m where m.id=message_id and m.sender_id=auth.uid()));
create policy "receipts_insert_own" on public.message_receipts for insert to authenticated with check(user_id=auth.uid());
create policy "receipts_update_own" on public.message_receipts for update to authenticated
 using(user_id=auth.uid()) with check(user_id=auth.uid());

-- Statuses
create policy "statuses_read_visible" on public.statuses for select to authenticated
 using(expires_at>now() and (user_id=auth.uid() or privacy='everyone' or public.is_admin()
  or (privacy='contacts' and exists(
   select 1 from public.conversations c
   join public.conversation_members a on a.conversation_id=c.id
   join public.conversation_members b on b.conversation_id=c.id
   where c.conversation_type='direct' and a.user_id=auth.uid() and b.user_id=statuses.user_id))));
create policy "statuses_insert_own" on public.statuses for insert to authenticated with check(user_id=auth.uid());
create policy "statuses_update_own" on public.statuses for update to authenticated
 using(user_id=auth.uid() or public.is_admin()) with check(user_id=auth.uid() or public.is_admin());
create policy "statuses_delete_own" on public.statuses for delete to authenticated using(user_id=auth.uid() or public.is_admin());
create policy "status_views_read_related" on public.status_views for select to authenticated
 using(viewer_id=auth.uid() or exists(select 1 from public.statuses s where s.id=status_id and s.user_id=auth.uid()));
create policy "status_views_insert_self" on public.status_views for insert to authenticated with check(viewer_id=auth.uid());
create policy "status_reactions_read_related" on public.status_reactions for select to authenticated
 using(user_id=auth.uid() or exists(select 1 from public.statuses s where s.id=status_id and s.user_id=auth.uid()));
create policy "status_reactions_manage_own" on public.status_reactions for all to authenticated
 using(user_id=auth.uid()) with check(user_id=auth.uid());

-- Communities
create policy "communities_read_member_admin" on public.communities for select to authenticated
 using(public.is_admin() or exists(select 1 from public.community_members cm where cm.community_id=id and cm.user_id=auth.uid()));
create policy "communities_create_admin" on public.communities for insert to authenticated
 with check(public.is_admin() and created_by=auth.uid());
create policy "communities_update_admin" on public.communities for update to authenticated
 using(public.is_admin()) with check(public.is_admin());
create or replace function public.is_community_member(cid uuid, uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.community_members where community_id=cid and user_id=uid);
$$;
create policy "community_members_read" on public.community_members for select to authenticated
 using(user_id=auth.uid() or public.is_admin() or public.is_community_member(community_id));
create policy "community_members_manage_admin" on public.community_members for all to authenticated
 using(public.is_admin()) with check(public.is_admin());
create policy "community_groups_read" on public.community_groups for select to authenticated
 using(public.is_admin() or exists(select 1 from public.community_members cm where cm.community_id=community_id and cm.user_id=auth.uid()));
create policy "community_groups_manage_admin" on public.community_groups for all to authenticated
 using(public.is_admin()) with check(public.is_admin());

-- Documents: authenticated users can read published records; only admins manage.
create policy "doc_categories_read" on public.document_categories for select to authenticated using(true);
create policy "doc_categories_admin_manage" on public.document_categories for all to authenticated
 using(public.is_admin()) with check(public.is_admin());
create policy "documents_read_published" on public.documents for select to authenticated
 using(is_published or public.is_admin());
create policy "documents_admin_insert" on public.documents for insert to authenticated
 with check(public.is_admin() and uploaded_by=auth.uid());
create policy "documents_admin_update" on public.documents for update to authenticated
 using(public.is_admin()) with check(public.is_admin());
create policy "documents_admin_delete" on public.documents for delete to authenticated using(public.is_admin());

-- Notifications: Edge Functions/service role should create push notifications.
create policy "notifications_read_own" on public.notifications for select to authenticated
 using(recipient_id=auth.uid() or public.is_admin());
create policy "notifications_update_own" on public.notifications for update to authenticated
 using(recipient_id=auth.uid()) with check(recipient_id=auth.uid());
create policy "notifications_admin_insert" on public.notifications for insert to authenticated
 with check(public.is_admin());

-- Calls, blocks, reports, app settings
create policy "calls_read_participants" on public.calls for select to authenticated
 using(caller_id=auth.uid() or callee_id=auth.uid() or public.is_admin());
create policy "calls_start_self" on public.calls for insert to authenticated with check(caller_id=auth.uid());
create policy "calls_update_participant" on public.calls for update to authenticated
 using(caller_id=auth.uid() or callee_id=auth.uid() or public.is_admin())
 with check(caller_id=auth.uid() or callee_id=auth.uid() or public.is_admin());
create policy "blocks_owner_manage" on public.blocked_users for all to authenticated
 using(blocker_id=auth.uid()) with check(blocker_id=auth.uid());
create policy "reports_create_self" on public.reports for insert to authenticated with check(reporter_id=auth.uid());
create policy "reports_read_reporter_admin" on public.reports for select to authenticated
 using(reporter_id=auth.uid() or public.is_admin());
create policy "reports_admin_update" on public.reports for update to authenticated
 using(public.is_admin()) with check(public.is_admin());
create policy "settings_read_auth" on public.app_settings for select to authenticated using(true);
create policy "settings_admin_manage" on public.app_settings for all to authenticated
 using(public.is_admin()) with check(public.is_admin());

-- Storage buckets. Private buckets require signed URLs or authenticated downloads.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('avatars','avatars',true,5242880,array['image/jpeg','image/png','image/webp']),
 ('chat-media','chat-media',false,52428800,array['image/jpeg','image/png','image/webp','video/mp4','audio/mpeg','audio/mp4','audio/webm','application/pdf']),
 ('status-media','status-media',false,52428800,array['image/jpeg','image/png','image/webp','video/mp4']),
 ('group-media','group-media',true,5242880,array['image/jpeg','image/png','image/webp']),
 ('documents','documents',false,104857600,array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','image/jpeg','image/png'])
on conflict(id) do nothing;

create policy "avatar_public_read" on storage.objects for select using(bucket_id='avatars');
create policy "avatar_owner_insert" on storage.objects for insert to authenticated
 with check(bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "avatar_owner_update" on storage.objects for update to authenticated
 using(bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text)
 with check(bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "avatar_owner_delete" on storage.objects for delete to authenticated
 using(bucket_id='avatars' and ((storage.foldername(name))[1]=auth.uid()::text or public.is_admin()));
create policy "group_media_public_read" on storage.objects for select using(bucket_id='group-media');
create policy "group_media_admin_upload" on storage.objects for insert to authenticated
 with check(bucket_id='group-media' and public.is_admin());
create policy "chat_media_member_read" on storage.objects for select to authenticated
 using(bucket_id='chat-media' and exists(
  select 1 from public.message_attachments a join public.messages m on m.id=a.message_id
  where a.storage_path=name and public.is_conversation_member(m.conversation_id)));
create policy "chat_media_auth_upload" on storage.objects for insert to authenticated with check(bucket_id='chat-media');
create policy "status_media_auth_read" on storage.objects for select to authenticated using(bucket_id='status-media');
create policy "status_media_owner_upload" on storage.objects for insert to authenticated
 with check(bucket_id='status-media' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "status_media_owner_delete" on storage.objects for delete to authenticated
 using(bucket_id='status-media' and ((storage.foldername(name))[1]=auth.uid()::text or public.is_admin()));
create policy "documents_auth_read" on storage.objects for select to authenticated using(bucket_id='documents');
create policy "documents_admin_upload" on storage.objects for insert to authenticated
 with check(bucket_id='documents' and public.is_admin());
create policy "documents_admin_update_storage" on storage.objects for update to authenticated
 using(bucket_id='documents' and public.is_admin()) with check(bucket_id='documents' and public.is_admin());
create policy "documents_admin_delete_storage" on storage.objects for delete to authenticated
 using(bucket_id='documents' and public.is_admin());

-- Enable Realtime for core live-update tables.
do $$
declare t text;
begin
 foreach t in array array['messages','conversation_members','conversations','group_members','statuses','notifications','documents','message_reactions','message_receipts']
 loop
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
   and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t)
  then execute format('alter publication supabase_realtime add table public.%I',t); end if;
 end loop;
end $$;

commit;

-- FIRST SUPER ADMIN: register your own account in the app first.
-- Copy your UUID from Supabase > Authentication > Users, then run separately:
-- insert into public.user_roles(user_id,role)
-- values('YOUR-AUTH-USER-UUID','super_admin')
-- on conflict(user_id,role) do nothing;
--
-- Only a super_admin can grant another admin:
-- insert into public.user_roles(user_id,role,granted_by)
-- values('TARGET-USER-UUID','admin','YOUR-SUPER-ADMIN-UUID')
-- on conflict(user_id,role) do nothing;
--
-- Group leader assignment: an authorized admin/leader adds the user
-- to public.group_members with group_role='leader'.
--
-- App-specific follow-up still required:
-- * Admission-number/name login resolution via secure Edge Function or server.
-- * Web Push sending via Edge Function using VAPID private key stored as secret.
-- * Native Android push via Firebase Cloud Messaging (FCM) or equivalent.
-- * WebRTC/calling provider integration.
-- * Never expose service_role key or database password in client code.
