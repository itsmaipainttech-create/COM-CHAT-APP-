-- ============================================================
-- ZACAST STUDENT CONNECT - Migration 008
-- Adds student/lecturer customizable profile `username` (~handle)
-- and ensures Realtime + call status notifications work cleanly.
-- Safe & additive — can be re-run idempotently.
-- ============================================================

alter table public.profiles
  add column if not exists username text;

create unique index if not exists idx_profiles_username_lower
  on public.profiles (lower(username))
  where username is not null and btrim(username) <> '';

-- Ensure `calls` table is included in Supabase Realtime publication so incoming audio/video calls ring automatically
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'calls'
  ) then
    alter publication supabase_realtime add table public.calls;
  end if;
exception when others then
  null;
end $$;
