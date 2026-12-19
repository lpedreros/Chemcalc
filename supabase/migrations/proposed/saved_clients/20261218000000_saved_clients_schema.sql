-- ============================================================================
-- PROPOSED -- NOT APPLIED. Do not run against the live database before Sentinel's pre-flight and Leo's approval.
-- Project rnrzjlfpwxzomupnxikt. Migration name: saved_clients_schema
-- Apply order: this file first, then 20261218000100_saved_clients_import.sql (once).
--
-- WHAT THIS DOES (one transaction; commits only if every check passes):
--   1. pre-flight: auth.users and public.update_updated_at() exist
--   2. public.clients (a Pro user's saved clients) and public.client_boats (the boats of one client)
--   3. length limits (200 characters per text field, 254 for email), indexes on user_id and client_id, updated_at triggers
--   4. row level security on both tables; policies for the authenticated role only: select, insert, update, delete where
--      auth.uid() = user_id. On client_boats, insert and update also require that client_id belongs to auth.uid()
--   5. grants: everything is revoked from public, anon and authenticated, then authenticated gets the four row privileges
--   6. post-flight: RLS on, four policies per table, none of them for anon, no privilege for anon, authenticated holds only the four row privileges
-- Idempotent. Rollback: rollback.sql next to this file.
-- ============================================================================
begin;
-- >>> MIGRATION BODY BEGIN (live_rehearsal_rolled_back.sql would embed this block verbatim)

do $$
begin
  if to_regclass('auth.users') is null then
    raise exception 'auth.users not found';
  end if;
  if to_regprocedure('public.update_updated_at()') is null then
    raise exception 'public.update_updated_at() not found';
  end if;
end $$;

create table if not exists public.clients (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company    text,
  first_name text,
  last_name  text,
  phone      text,
  email      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clients_length_limits check (
    char_length(company) <= 200 and char_length(first_name) <= 200 and char_length(last_name) <= 200
    and char_length(phone) <= 200 and char_length(email) <= 254)
);

create table if not exists public.client_boats (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references public.clients(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text,
  make       text,
  model      text,
  number     text,
  year       text,
  hin        text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_boats_length_limits check (
    char_length(name) <= 200 and char_length(make) <= 200 and char_length(model) <= 200
    and char_length(number) <= 200 and char_length(year) <= 200 and char_length(hin) <= 200)
);

create index if not exists clients_user_id_idx on public.clients (user_id);
create index if not exists client_boats_client_id_idx on public.client_boats (client_id);
create index if not exists client_boats_user_id_idx on public.client_boats (user_id);

drop trigger if exists set_updated_at on public.clients;
create trigger set_updated_at before update on public.clients
  for each row execute procedure public.update_updated_at();
drop trigger if exists set_updated_at on public.client_boats;
create trigger set_updated_at before update on public.client_boats
  for each row execute procedure public.update_updated_at();

alter table public.clients enable row level security;
alter table public.client_boats enable row level security;

drop policy if exists "Users can read their own clients" on public.clients;
drop policy if exists "Users can insert their own clients" on public.clients;
drop policy if exists "Users can update their own clients" on public.clients;
drop policy if exists "Users can delete their own clients" on public.clients;
create policy "Users can read their own clients" on public.clients
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users can insert their own clients" on public.clients
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users can update their own clients" on public.clients
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users can delete their own clients" on public.clients
  for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Users can read their own client boats" on public.client_boats;
drop policy if exists "Users can insert their own client boats" on public.client_boats;
drop policy if exists "Users can update their own client boats" on public.client_boats;
drop policy if exists "Users can delete their own client boats" on public.client_boats;
create policy "Users can read their own client boats" on public.client_boats
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users can insert their own client boats" on public.client_boats
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.clients c where c.id = client_id and c.user_id = (select auth.uid())));
create policy "Users can update their own client boats" on public.client_boats
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.clients c where c.id = client_id and c.user_id = (select auth.uid())));
create policy "Users can delete their own client boats" on public.client_boats
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.clients from public, anon, authenticated;
revoke all on public.client_boats from public, anon, authenticated;
grant select, insert, update, delete on public.clients to authenticated;
grant select, insert, update, delete on public.client_boats to authenticated;

do $$
declare
  t text;
  n int;
begin
  foreach t in array array['clients', 'client_boats'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception 'row level security is off on public.%', t;
    end if;
    select count(*) into n from pg_policies where schemaname = 'public' and tablename = t;
    if n <> 4 then
      raise exception 'public.% has % policies, expected 4', t, n;
    end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                and not ('authenticated' = any (roles))) then
      raise exception 'public.% has a policy that is not for authenticated only', t;
    end if;
    if has_table_privilege('anon', ('public.' || t)::regclass, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'anon holds a privilege on public.%', t;
    end if;
    if has_table_privilege('authenticated', ('public.' || t)::regclass, 'truncate,references,trigger') then
      raise exception 'authenticated holds more than the four row privileges on public.%', t;
    end if;
  end loop;
end $$;

-- <<< MIGRATION BODY END
commit;
