-- ============================================================================
-- APPLIED on 2026-12-06 as version 20261206202348 (Sentinel, after review); the statements below are unchanged from what was proposed. Project rnrzjlfpwxzomupnxikt (shared by testing.chemcalc.co and chemcalc.co).
-- Database pieces of the logo copy: the `logo-import` Edge Function downloads the image at a Pro user's Logo URL once, keeps a copy
-- in ChemCalc's own storage and records it on the user's profile. Pages then draw the copy.
--
--  a) profiles: three new columns (copy address, address it was made from, time copied) that ONLY the server can write.
--     profiles uses COLUMN-level grants: `authenticated` has column SELECT on the existing columns and column UPDATE on exactly 17 named
--     columns, no table-level SELECT or UPDATE; `anon` has REFERENCES only. A new column inherits nothing, so the one grant below
--     (SELECT for `authenticated`) is the only grant these columns get. There is NO update grant of any kind: a signed-in user
--     cannot write a copy address that points anywhere else.
--  b) bucket `business-logos`: public (objects are served by address), 500,000 bytes, PNG/JPEG/GIF/WebP only. NO policy on
--     storage.objects for this bucket: the service role bypasses row security, a public bucket serves objects without a select
--     policy, and with no select policy nobody can list the bucket or upload to it.
--  c) public.logo_import_log: the per-user limit log (same pattern as estimate_pdf_renders). Never an address, host, file or image.
--
-- Idempotent and one transaction. Undo with rollback.sql.
-- ============================================================================
begin;

-- a) profiles ----------------------------------------------------------------------------------------------------------------
alter table public.profiles
  add column if not exists biz_logo_copy_url    text,
  add column if not exists biz_logo_copy_source text,
  add column if not exists biz_logo_copied_at   timestamptz;

alter table public.profiles drop constraint if exists profiles_biz_logo_copy_url_check;
alter table public.profiles add  constraint profiles_biz_logo_copy_url_check
  check (biz_logo_copy_url is null or (char_length(biz_logo_copy_url) <= 600 and position('/storage/v1/object/public/business-logos/' in biz_logo_copy_url) > 0));
alter table public.profiles drop constraint if exists profiles_biz_logo_copy_source_check;
alter table public.profiles add  constraint profiles_biz_logo_copy_source_check
  check (biz_logo_copy_source is null or char_length(biz_logo_copy_source) <= 2000);
alter table public.profiles drop constraint if exists profiles_biz_logo_copy_all_or_none_check;
alter table public.profiles add  constraint profiles_biz_logo_copy_all_or_none_check
  check ((biz_logo_copy_url is null and biz_logo_copy_source is null and biz_logo_copied_at is null)
      or (biz_logo_copy_url is not null and biz_logo_copy_source is not null and biz_logo_copied_at is not null));

grant select (biz_logo_copy_url, biz_logo_copy_source, biz_logo_copied_at) on public.profiles to authenticated;
-- (no update grant to anyone but the service role, which owns the table's default privileges)

-- b) the bucket --------------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('business-logos', 'business-logos', true, 500000, array['image/png','image/jpeg','image/gif','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 500000, allowed_mime_types = excluded.allowed_mime_types;
-- deliberately NO policy on storage.objects for this bucket

-- c) the log table -----------------------------------------------------------------------------------------------------------
create table if not exists public.logo_import_log (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  status     text        not null default 'started' check (status in ('started','ok','failed','limited')),
  reason     text        check (reason is null or char_length(reason) <= 40),
  created_at timestamptz not null default now()
);
create index if not exists logo_import_log_user_idx    on public.logo_import_log (user_id, created_at);
create index if not exists logo_import_log_created_idx on public.logo_import_log (created_at);
alter table public.logo_import_log enable row level security;
-- deliberately no policies: nothing but the service role (which bypasses RLS) can read or write
revoke all on table public.logo_import_log from anon, authenticated, public, service_role;
grant select, insert, update, delete on table public.logo_import_log to service_role;

commit;
