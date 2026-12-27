-- ============================================================================
-- PROPOSED -- NOT APPLIED. Project rnrzjlfpwxzomupnxikt.
-- Send log for the daily limits of the `send-feedback` Edge Function (over any rolling 24 h: 5 from visitors without an
-- account, 3 per signed-in account, 10 from all signed-in accounts together).
--
-- What it stores: one row per feedback email, with the time and, for a signed-in caller, a SHA-256 HASH of the account id
-- (null for a visitor without an account). No address, no IP, no message text. The function deletes rows older than 30 days.
--
-- Who can touch it: the service role only. Row level security is ON with NO policies, so the browser keys (anon,
-- authenticated) are denied twice: no policy, and no table privilege (Supabase's default privileges grant new public
-- tables to anon and authenticated, and those are revoked explicitly below).
--
-- Idempotent (IF NOT EXISTS; REVOKE/GRANT/ENABLE can be repeated) and one transaction. Undo with rollback.sql.
-- ============================================================================
begin;

create table if not exists public.feedback_send_log (
  id           uuid        primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  account_hash text
);

create index if not exists feedback_send_log_created_at_idx on public.feedback_send_log (created_at);
create index if not exists feedback_send_log_account_idx    on public.feedback_send_log (account_hash, created_at);

alter table public.feedback_send_log enable row level security;
-- No policies: nothing but the service role (which bypasses RLS) can read or write.

-- service_role is revoked too: the default privileges give it ALL, and the function only needs select, insert and delete.
revoke all on table public.feedback_send_log from anon, authenticated, public, service_role;
grant select, insert, delete on table public.feedback_send_log to service_role;

commit;
