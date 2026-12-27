-- ============================================================================
-- PROPOSED -- NOT APPLIED. Project rnrzjlfpwxzomupnxikt.
-- Online payment for lettering orders. Run after 20261228090000_lettering_orders.sql, in one paste.
--
--   lettering_orders          gains the pay link's token, the final price, the ship-to address, when the customer
--                             confirmed the spelling and sizes, whether the order waits for its first payment, and
--                             which part was asked for by email
--   lettering_settings        gains the board's list for sent estimates (may be empty)
--   lettering_payments        one row per payment: order, part, how, test or live, cents, state, Stripe ids
--
-- An order that waits for its first payment holds work_until = 'infinity', so lettering_claim and the search for
-- unfinished orders pass it by until lettering_mark_paid clears it.
--
-- Row level security as on the other four tables: anon has no privilege, the owner (app_metadata role "owner") reads,
-- and only the functions write.
--
-- Safe to run twice, one transaction, and every row already there stays as it is. Undo with rollback.sql.
-- ============================================================================
begin;

alter table public.lettering_orders
  add column if not exists pay_token   text,
  add column if not exists price_cents bigint check (price_cents >= 0),
  add column if not exists ship_cents  bigint check (ship_cents >= 0),
  add column if not exists ship_to     jsonb,
  add column if not exists checked_at  timestamptz,
  add column if not exists waiting     boolean not null default false,
  add column if not exists due_part    text check (due_part in ('deposit', 'full', 'balance')),
  add column if not exists linked_at   timestamptz,
  add column if not exists link_count  integer not null default 0;

create unique index if not exists lettering_orders_pay_token_idx on public.lettering_orders (pay_token);

alter table public.lettering_settings add column if not exists list_sent text;

create table if not exists public.lettering_payments (
  id             uuid        primary key default gen_random_uuid(),
  order_id       uuid        not null,          -- no reference: a payment stays on record whatever happens to the order
  part           text        not null check (part in ('full', 'deposit', 'balance', 'other')),
  how            text        not null check (how in ('stripe', 'cash', 'check', 'zelle', 'venmo', 'cashapp', 'paypal', 'other')),
  mode           text        not null check (mode in ('test', 'live')),
  amount         bigint      not null check (amount >= 0),           -- before tax, without shipping, cents
  shipping       bigint      not null default 0 check (shipping >= 0),
  tax            bigint      not null default 0 check (tax >= 0),
  total          bigint      not null default 0 check (total >= 0),
  state          text        not null default 'open' check (state in ('open', 'paid', 'expired', 'refunded', 'part refunded', 'check')),
  refunded       bigint      not null default 0 check (refunded >= 0),
  session_id     text        unique,
  payment_intent text,
  problem        text,
  told_at        timestamptz,                    -- when the shop was told of the payment
  created_at     timestamptz not null default now(),
  paid_at        timestamptz
);

create index if not exists lettering_payments_order_idx on public.lettering_payments (order_id, created_at);
-- an order never has two payment pages open at once
create unique index if not exists lettering_payments_one_open_idx on public.lettering_payments (order_id) where state = 'open';

alter table public.lettering_payments enable row level security;
revoke all on table public.lettering_payments from public, anon, authenticated, service_role;
grant select, insert, update on table public.lettering_payments to service_role;
grant select on table public.lettering_payments to authenticated;

do $do$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'lettering_payments' and policyname = 'lettering_payments_owner_select') then
    create policy lettering_payments_owner_select on public.lettering_payments for select to authenticated
      using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner');
  end if;
end
$do$;

-- Saves a new order under the daily limits of any rolling 24 hours. Orders that send emails at once: 10 for the site, 3
-- for one address, 4 for one network address. Orders that wait for a payment are counted apart: 40, 8 and 8. The same id
-- gives the same number. Network address hashes older than 30 days are cleared.
create or replace function public.lettering_save_order(p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  v_id    uuid := (p_order ->> 'id')::uuid;
  v_ip    text := p_order ->> 'ip_hash';
  v_wait  boolean := coalesce((p_order ->> 'waiting')::boolean, false);
  v_since timestamptz := now() - interval '24 hours';
  v_row   public.lettering_orders;
  v_all   bigint;
  v_email bigint;
  v_net   bigint;
begin
  perform pg_advisory_xact_lock(hashtext('lettering_save_order'));   -- one save at a time, so the limits hold
  select * into v_row from public.lettering_orders where id = v_id;
  if found then
    return jsonb_build_object('result', 'same', 'number', v_row.number, 'kind', v_row.kind);
  end if;
  update public.lettering_orders set ip_hash = null where ip_hash is not null and created_at < now() - interval '30 days';
  select count(*), count(*) filter (where lower(email) = lower(p_order ->> 'email')), count(*) filter (where ip_hash = v_ip)
    into v_all, v_email, v_net
    from public.lettering_orders where created_at > v_since and waiting = v_wait;
  if v_all >= (case when v_wait then 40 else 10 end)
     or v_email >= (case when v_wait then 8 else 3 end)
     or v_net >= (case when v_wait then 8 else 4 end)
  then
    return jsonb_build_object('result', 'limit');
  end if;
  insert into public.lettering_orders
    (id, kind, name, email, phone, zip, message, fulfill, skip_measure, confirmed_sizes, confirmed_at, pieces, totals, origin, ip_hash,
     waiting, pay_token, price_cents, ship_cents, checked_at, work_until)
  values
    (v_id, p_order ->> 'kind', p_order ->> 'name', p_order ->> 'email', coalesce(p_order ->> 'phone', ''), coalesce(p_order ->> 'zip', ''),
     coalesce(p_order ->> 'message', ''), p_order ->> 'fulfill', coalesce((p_order ->> 'skip_measure')::boolean, false),
     nullif(p_order -> 'confirmed_sizes', 'null'::jsonb), (p_order ->> 'confirmed_at')::timestamptz,
     p_order -> 'pieces', p_order -> 'totals', p_order ->> 'origin', v_ip,
     v_wait, p_order ->> 'pay_token', (p_order ->> 'price_cents')::bigint, (p_order ->> 'ship_cents')::bigint,
     (p_order ->> 'checked_at')::timestamptz, case when v_wait then 'infinity'::timestamptz end)
  returning * into v_row;
  return jsonb_build_object('result', 'new', 'number', v_row.number, 'kind', v_row.kind);
end $fn$;

-- Marks a payment paid. Of any number of callers, one gets 'first' (or 'check', when the payment does not fit the order)
-- and the others get 'again'. p_facts: problem, tax, total, payment_intent, ship_to, each optional. 'starts' says that
-- the order was waiting and is now paid for in full, so its steps can run.
create or replace function public.lettering_mark_paid(p_payment uuid, p_facts jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  v_pay     public.lettering_payments;
  v_row     public.lettering_orders;
  v_order   boolean;
  v_problem text := nullif(p_facts ->> 'problem', '');
  v_paid    bigint := 0;
  v_starts  boolean := false;
begin
  select * into v_pay from public.lettering_payments where id = p_payment;
  if not found then
    return jsonb_build_object('result', 'missing');
  end if;
  select * into v_row from public.lettering_orders where id = v_pay.order_id for update;   -- one order's payments one at a time
  v_order := found;
  select * into v_pay from public.lettering_payments where id = p_payment for update;
  if v_pay.state not in ('open', 'expired') then
    return jsonb_build_object('result', 'again', 'state', v_pay.state);
  end if;
  if v_order then
    select coalesce(sum(amount + shipping), 0) into v_paid from public.lettering_payments
     where order_id = v_pay.order_id and id <> v_pay.id and state in ('paid', 'part refunded');
  end if;
  if v_problem is null then
    if not v_order then
      v_problem := 'the order is not there any more';
    elsif v_row.cancelled_at is not null then
      v_problem := 'the order is cancelled';
    elsif v_pay.part in ('deposit', 'full') and exists (select 1 from public.lettering_payments
            where order_id = v_pay.order_id and id <> v_pay.id and part = v_pay.part and state in ('paid', 'part refunded')) then
      v_problem := 'this part was already paid';
    elsif v_row.price_cents is not null and v_paid + v_pay.amount + v_pay.shipping > v_row.price_cents + coalesce(v_row.ship_cents, 0) then
      v_problem := 'it is more than what was left to pay';
    end if;
  end if;
  if v_problem is null then
    v_starts := v_row.waiting and (v_row.price_cents is null or v_paid + v_pay.amount + v_pay.shipping >= v_row.price_cents + coalesce(v_row.ship_cents, 0));
  end if;
  update public.lettering_payments
     set state = case when v_problem is null then 'paid' else 'check' end, problem = v_problem,
         tax = coalesce((p_facts ->> 'tax')::bigint, tax), total = coalesce((p_facts ->> 'total')::bigint, total),
         payment_intent = coalesce(p_facts ->> 'payment_intent', payment_intent), paid_at = now(),
         told_at = case when v_starts then now() else told_at end     -- the order's own email to the shop tells of it
   where id = p_payment;
  if v_problem is null then
    update public.lettering_orders
       set waiting = waiting and not v_starts, work_until = case when v_starts then null else work_until end,
           ship_to = coalesce(nullif(p_facts -> 'ship_to', 'null'::jsonb), ship_to), due_part = null, updated_at = now()
     where id = v_row.id;
  end if;
  return jsonb_build_object('result', case when v_problem is null then 'first' else 'check' end, 'problem', v_problem, 'starts', v_starts);
end $fn$;

revoke all on function public.lettering_save_order(jsonb), public.lettering_mark_paid(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.lettering_save_order(jsonb), public.lettering_mark_paid(uuid, jsonb) to service_role;

commit;

-- After applying, the list for sent estimates can be named in the settings row (nothing of it is in the repo):
--   update public.lettering_settings set list_sent = '<the list id read from the board>';
