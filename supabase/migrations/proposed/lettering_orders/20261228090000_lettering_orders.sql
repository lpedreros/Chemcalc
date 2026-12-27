-- ============================================================================
-- PROPOSED -- NOT APPLIED. Project rnrzjlfpwxzomupnxikt.
-- Lettering orders, vinyl stock and the Trello settings for the `lettering-order` Edge Function and the owner's page
-- (lettering-orders.html).
--
--   lettering_orders          one row per order or price request, numbered from 1001
--   lettering_colors          every vinyl color: film, roll width, feet left (below zero = short), reorder point
--   lettering_stock_changes   every change of a color's feet
--   lettering_settings        one row: whose saved Trello connection, which board, lists and label
--
-- Who can touch them: row level security is ON everywhere. anon has no privilege. The owner (a signed-in account whose
-- app_metadata role is "owner") reads them all, deletes orders, writes the settings, and changes stock through
-- lettering_stock(). The service role has only what the functions use. Stock is changed only inside the database
-- functions below, so a change and the feet left are written together or not at all.
--
-- Idempotent and one transaction. Undo with rollback.sql.
-- ============================================================================
begin;

create sequence if not exists public.lettering_number start 1001;

create table if not exists public.lettering_orders (
  id                uuid        primary key,
  number            bigint      not null unique default nextval('public.lettering_number'),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  kind              text        not null check (kind in ('order', 'request')),
  name              text        not null,
  email             text        not null,
  phone             text        not null default '',
  zip               text        not null default '',
  message           text        not null default '',
  fulfill           text        not null check (fulfill in ('ship', 'install')),
  skip_measure      boolean     not null default false,
  confirmed_sizes   jsonb,
  confirmed_at      timestamptz,
  pieces            jsonb       not null,
  totals            jsonb       not null,
  origin            text,
  ip_hash           text,
  thanks            jsonb,
  thanks_again      integer     not null default 0,
  shop              jsonb,
  shop_again        integer     not null default 0,
  files             jsonb,
  vinyl             jsonb,
  vinyl_taken_at    timestamptz,
  vinyl_returned_at timestamptz,
  card_id           text,
  card_url          text,
  card_list         text,
  card_state        text        check (card_state in ('ok', 'missing', 'closed')),
  card_done         boolean     not null default false,
  card_error        text,
  accepted_at       timestamptz,
  cancelled_at      timestamptz,
  work_until        timestamptz,
  done_at           timestamptz
);

create index if not exists lettering_orders_created_at_idx on public.lettering_orders (created_at);
create index if not exists lettering_orders_email_idx      on public.lettering_orders (lower(email), created_at);
create index if not exists lettering_orders_ip_idx         on public.lettering_orders (ip_hash, created_at);
create index if not exists lettering_orders_unfinished_idx on public.lettering_orders (updated_at) where done_at is null;

create table if not exists public.lettering_colors (
  film          integer     not null check (film in (220, 225, 651)),
  color         text        not null check (char_length(color) between 1 and 40),
  roll_width    numeric     not null default 30 check (roll_width > 0 and roll_width <= 100),
  feet_left     numeric     not null default 0,
  reorder_point numeric     not null default 6 check (reorder_point >= 0),
  updated_at    timestamptz not null default now(),
  primary key (film, color)
);

create table if not exists public.lettering_stock_changes (
  id           bigint      generated always as identity primary key,
  created_at   timestamptz not null default now(),
  film         integer     not null,
  color        text        not null,
  kind         text        not null check (kind in ('roll', 'order', 'cancel', 'other', 'measured')),
  feet         numeric     not null,
  left_after   numeric     not null,
  order_number bigint
);

create table if not exists public.lettering_settings (
  one            boolean primary key default true check (one),
  trello_user    uuid    not null,
  board_id       text    not null,
  list_order     text    not null,
  list_request   text    not null,
  accepted_lists text[]  not null,
  list_cancelled text    not null,
  label_id       text
);

alter table public.lettering_orders        enable row level security;
alter table public.lettering_colors        enable row level security;
alter table public.lettering_stock_changes enable row level security;
alter table public.lettering_settings      enable row level security;

-- Supabase grants new tables and sequences to anon, authenticated and service_role by default: take it all back first.
revoke all on table public.lettering_orders, public.lettering_colors, public.lettering_stock_changes, public.lettering_settings
  from public, anon, authenticated, service_role;
revoke all on sequence public.lettering_number from public, anon, authenticated, service_role;

grant select, update on table public.lettering_orders to service_role;
grant select on table public.lettering_colors, public.lettering_stock_changes, public.lettering_settings to service_role;

grant select, delete on table public.lettering_orders to authenticated;
grant select on table public.lettering_colors, public.lettering_stock_changes to authenticated;
grant select, insert, update on table public.lettering_settings to authenticated;

drop policy if exists lettering_orders_owner_select on public.lettering_orders;
drop policy if exists lettering_orders_owner_delete on public.lettering_orders;
drop policy if exists lettering_colors_owner_select on public.lettering_colors;
drop policy if exists lettering_stock_changes_owner_select on public.lettering_stock_changes;
drop policy if exists lettering_settings_owner on public.lettering_settings;

create policy lettering_orders_owner_select on public.lettering_orders for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner');
create policy lettering_orders_owner_delete on public.lettering_orders for delete to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner');
create policy lettering_colors_owner_select on public.lettering_colors for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner');
create policy lettering_stock_changes_owner_select on public.lettering_stock_changes for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner');
create policy lettering_settings_owner on public.lettering_settings for all to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner');

-- Saves a new order under the daily limits (any rolling 24 h: 10 for the site, 3 for one address, 4 for one network
-- address). The same id gives the same number. Network address hashes older than 30 days are cleared.
create or replace function public.lettering_save_order(p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  v_id    uuid := (p_order ->> 'id')::uuid;
  v_ip    text := p_order ->> 'ip_hash';
  v_since timestamptz := now() - interval '24 hours';
  v_row   public.lettering_orders;
begin
  perform pg_advisory_xact_lock(hashtext('lettering_save_order'));   -- one save at a time, so the limits hold
  select * into v_row from public.lettering_orders where id = v_id;
  if found then
    return jsonb_build_object('result', 'same', 'number', v_row.number, 'kind', v_row.kind);
  end if;
  update public.lettering_orders set ip_hash = null where ip_hash is not null and created_at < now() - interval '30 days';
  if (select count(*) from public.lettering_orders where created_at > v_since) >= 10
     or (select count(*) from public.lettering_orders where created_at > v_since and lower(email) = lower(p_order ->> 'email')) >= 3
     or (v_ip is not null and (select count(*) from public.lettering_orders where created_at > v_since and ip_hash = v_ip) >= 4)
  then
    return jsonb_build_object('result', 'limit');
  end if;
  insert into public.lettering_orders
    (id, kind, name, email, phone, zip, message, fulfill, skip_measure, confirmed_sizes, confirmed_at, pieces, totals, origin, ip_hash)
  values
    (v_id, p_order ->> 'kind', p_order ->> 'name', p_order ->> 'email', coalesce(p_order ->> 'phone', ''), coalesce(p_order ->> 'zip', ''),
     coalesce(p_order ->> 'message', ''), p_order ->> 'fulfill', coalesce((p_order ->> 'skip_measure')::boolean, false),
     nullif(p_order -> 'confirmed_sizes', 'null'::jsonb), (p_order ->> 'confirmed_at')::timestamptz,
     p_order -> 'pieces', p_order -> 'totals', p_order ->> 'origin', v_ip)
  returning * into v_row;
  return jsonb_build_object('result', 'new', 'number', v_row.number, 'kind', v_row.kind);
end $fn$;

-- Holds an order for one worker for p_seconds. False when another worker holds it.
create or replace function public.lettering_claim(p_order uuid, p_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $fn$
begin
  update public.lettering_orders set work_until = now() + make_interval(secs => p_seconds), updated_at = now()
   where id = p_order and (work_until is null or work_until < now());
  return found;
end $fn$;

-- Takes an order's vinyl off the colors, once. A color that is not listed is added, and ends below zero.
create or replace function public.lettering_take_vinyl(p_order uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  v_row   public.lettering_orders;
  v_color public.lettering_colors;
  v_line  jsonb;
  v_out   jsonb := '[]'::jsonb;
begin
  select * into v_row from public.lettering_orders where id = p_order for update;
  if not found then
    raise exception 'lettering_take_vinyl: no such order' using errcode = 'P0002';
  end if;
  if v_row.vinyl_taken_at is not null or v_row.cancelled_at is not null then
    return jsonb_build_object('taken_at', v_row.vinyl_taken_at, 'lines', coalesce(v_row.vinyl, '[]'::jsonb));
  end if;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    insert into public.lettering_colors (film, color) values ((v_line ->> 'film')::integer, v_line ->> 'color') on conflict do nothing;
    update public.lettering_colors set feet_left = feet_left - (v_line ->> 'feet')::numeric, updated_at = now()
     where film = (v_line ->> 'film')::integer and color = v_line ->> 'color'
    returning * into v_color;
    insert into public.lettering_stock_changes (film, color, kind, feet, left_after, order_number)
    values (v_color.film, v_color.color, 'order', -(v_line ->> 'feet')::numeric, v_color.feet_left, v_row.number);
    v_out := v_out || jsonb_build_object('film', v_color.film, 'color', v_color.color, 'feet', (v_line ->> 'feet')::numeric,
                                         'left', v_color.feet_left, 'reorder', v_color.reorder_point);
  end loop;
  update public.lettering_orders set vinyl = v_out, vinyl_taken_at = now(), updated_at = now() where id = p_order;
  return jsonb_build_object('taken_at', now(), 'lines', v_out);
end $fn$;

-- Cancels an order and puts back exactly what was taken off for it, once.
create or replace function public.lettering_cancel_order(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  v_row   public.lettering_orders;
  v_color public.lettering_colors;
  v_line  jsonb;
begin
  select * into v_row from public.lettering_orders where id = p_order for update;
  if not found then
    raise exception 'lettering_cancel_order: no such order' using errcode = 'P0002';
  end if;
  if v_row.cancelled_at is null then
    if v_row.vinyl_taken_at is not null and v_row.vinyl_returned_at is null then
      for v_line in select * from jsonb_array_elements(coalesce(v_row.vinyl, '[]'::jsonb)) loop
        insert into public.lettering_colors (film, color) values ((v_line ->> 'film')::integer, v_line ->> 'color') on conflict do nothing;
        update public.lettering_colors set feet_left = feet_left + (v_line ->> 'feet')::numeric, updated_at = now()
         where film = (v_line ->> 'film')::integer and color = v_line ->> 'color'
        returning * into v_color;
        insert into public.lettering_stock_changes (film, color, kind, feet, left_after, order_number)
        values (v_color.film, v_color.color, 'cancel', (v_line ->> 'feet')::numeric, v_color.feet_left, v_row.number);
      end loop;
      v_row.vinyl_returned_at := now();
    end if;
    v_row.cancelled_at := now();
    update public.lettering_orders set cancelled_at = v_row.cancelled_at, vinyl_returned_at = v_row.vinyl_returned_at, updated_at = now()
     where id = p_order;
  end if;
  return jsonb_build_object('cancelled_at', v_row.cancelled_at, 'returned_at', v_row.vinyl_returned_at);
end $fn$;

-- The owner's own changes: a roll added, feet used on another job, or what is left after measuring.
create or replace function public.lettering_stock(p_film integer, p_color text, p_kind text, p_feet numeric,
                                                  p_roll_width numeric default null, p_reorder_point numeric default null)
returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  v_old public.lettering_colors;
  v_new numeric;
begin
  if not (current_setting('role') = 'service_role' or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'owner') then
    raise exception 'lettering_stock: the shop owner only' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('roll', 'other', 'measured') or p_feet is null or p_feet < 0 or p_feet > 10000
     or (p_kind <> 'measured' and p_feet = 0) then
    raise exception 'lettering_stock: not a change this takes' using errcode = '22023';
  end if;
  insert into public.lettering_colors (film, color) values (p_film, p_color) on conflict do nothing;
  select * into v_old from public.lettering_colors where film = p_film and color = p_color for update;
  v_new := case p_kind when 'roll' then v_old.feet_left + p_feet when 'other' then v_old.feet_left - p_feet else p_feet end;
  update public.lettering_colors
     set feet_left = v_new, roll_width = coalesce(p_roll_width, roll_width),
         reorder_point = coalesce(p_reorder_point, reorder_point), updated_at = now()
   where film = p_film and color = p_color;
  insert into public.lettering_stock_changes (film, color, kind, feet, left_after)
  values (p_film, p_color, p_kind, v_new - v_old.feet_left, v_new);
  return jsonb_build_object('film', p_film, 'color', p_color, 'left', v_new);
end $fn$;

-- Supabase also grants every new function to anon and authenticated by default: take it back, then grant by name.
revoke all on function public.lettering_save_order(jsonb), public.lettering_claim(uuid, integer),
  public.lettering_take_vinyl(uuid, jsonb), public.lettering_cancel_order(uuid),
  public.lettering_stock(integer, text, text, numeric, numeric, numeric)
  from public, anon, authenticated, service_role;
grant execute on function public.lettering_save_order(jsonb), public.lettering_claim(uuid, integer),
  public.lettering_take_vinyl(uuid, jsonb), public.lettering_cancel_order(uuid),
  public.lettering_stock(integer, text, text, numeric, numeric, numeric)
  to service_role;
grant execute on function public.lettering_stock(integer, text, text, numeric, numeric, numeric) to authenticated;

commit;

-- After applying, the owner's account and the settings row are set by hand (nothing of either is in the repo):
--   app_metadata.role = "owner" on the owner's account;
--   insert into public.lettering_settings (trello_user, board_id, list_order, list_request, accepted_lists, list_cancelled, label_id)
--   values (...ids read from the board...);
