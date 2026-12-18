-- ============================================================================
-- PROPOSED -- NOT APPLIED. Rollback for 20261218000000_saved_clients_schema.sql.
-- Drops both tables (their rows, policies, triggers and indexes go with them). Saved estimates are not touched.
-- Idempotent.
-- ============================================================================
begin;

drop table if exists public.client_boats;
drop table if exists public.clients;

do $$
begin
  if to_regclass('public.clients') is not null or to_regclass('public.client_boats') is not null then
    raise exception 'a saved-clients table is still present';
  end if;
end $$;

commit;
