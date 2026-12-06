-- ============================================================================
-- APPLIED 2026-12-06 as version 20261206143143 (Sentinel). Project rnrzjlfpwxzomupnxikt.
-- Render log for the `estimate-pdf` Edge Function: the per-user limits (3 per minute, 40 per day) and the shared daily
-- Cloudflare Browser Run budget are counted from this table.
--
-- What it stores: when, which account, which view (summary, itemized, internal), how long the render took, and the outcome.
-- Never any estimate content, client name, email, phone, address or html. The function deletes rows older than 90 days.
--
-- Who can touch it: the service role only. Row level security is ON with NO policies, so the browser keys (anon,
-- authenticated) are denied twice: no policy, and no table privilege (Supabase's default privileges grant new public
-- tables to anon and authenticated, so they are revoked explicitly below). `service_role` is revoked first, then granted
-- exactly select, insert, update, delete (the default grant would also give it TRUNCATE, REFERENCES and TRIGGER).
--
-- Idempotent (IF NOT EXISTS; REVOKE/GRANT/ENABLE can be repeated) and one transaction. Undo with rollback.sql.
-- ============================================================================
begin;
create table if not exists public.estimate_pdf_renders (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  view       text        not null check (view in ('summary','itemized','internal')),
  status     text        not null default 'started' check (status in ('started','ok','failed','limited','busy')),
  ms         integer     check (ms is null or (ms >= 0 and ms <= 600000)),
  created_at timestamptz not null default now()
);
create index if not exists estimate_pdf_renders_user_idx    on public.estimate_pdf_renders (user_id, created_at);
create index if not exists estimate_pdf_renders_created_idx on public.estimate_pdf_renders (created_at);
alter table public.estimate_pdf_renders enable row level security;
-- deliberately no policies: nothing but the service role (which bypasses RLS) can read or write
revoke all on table public.estimate_pdf_renders from anon, authenticated, public, service_role;
grant select, insert, update, delete on table public.estimate_pdf_renders to service_role;
commit;
