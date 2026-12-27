-- ============================================================================
-- PROPOSED -- NOT APPLIED. Rollback for 20261228120000_lettering_payments.sql.
-- Drops the payments table with every payment recorded in it, the new columns of the orders and the settings, and the
-- mark-paid function, and puts the order-saving function back as it was. Orders stay. Orders that were waiting for a
-- payment become ordinary unfinished orders only if their work_until is cleared, which this does not do.
-- ============================================================================
begin;
drop function if exists public.lettering_mark_paid(uuid, jsonb);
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

drop table if exists public.lettering_payments;
drop index if exists public.lettering_orders_pay_token_idx;
alter table public.lettering_orders
  drop column if exists pay_token, drop column if exists price_cents, drop column if exists ship_cents, drop column if exists ship_to,
  drop column if exists checked_at, drop column if exists waiting, drop column if exists due_part, drop column if exists linked_at,
  drop column if exists link_count;
alter table public.lettering_settings drop column if exists list_sent;
commit;
