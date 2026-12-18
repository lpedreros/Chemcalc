-- ============================================================================
-- PROPOSED -- NOT APPLIED. Do not run against the live database before Sentinel's pre-flight and Leo's approval.
-- Project rnrzjlfpwxzomupnxikt. Migration name: saved_clients_import
-- Depends on: 20261218000000_saved_clients_schema.sql. Run once, after the schema. Running it again adds nothing.
--
-- WHAT THIS DOES (one transaction):
--   For every user, reads public.estimates from the newest (updated_at, then id) to the oldest and builds that user's
--   clients and, under each client, boats. Client fields: customer_first, customer_last, customer_phone, customer_email and
--   estimate_data->>'clientCompany'. Boat fields: boat_name, boat_make, boat_model, estimate_data->>'boatNumber',
--   estimate_data->>'boatYear', hin. The newest estimate of a client (or of a boat) gives its details.
--   An estimate with no client detail is skipped. A boat with no boat detail is skipped. A client or boat that matches
--   one already in public.clients / public.client_boats (an earlier run, or one the estimator saved) is left as it is.
--   Text values are trimmed and cut to the column limits (200 characters, 254 for email); blanks are stored as null.
--
-- MATCHING RULE (identical to the estimator's JavaScript, testing/clients.js; one shared fixture proves both):
--   All comparisons trim spaces, tabs and line breaks and ignore case.
--   Clients, same user, first match in order (existing rows by created_at then id, then clients made by this run):
--     1. both have an email: they match when the emails are equal, and nothing else is looked at;
--     2. otherwise they match when both have a first or last name, the first names are equal, the last names are equal
--        and the phone digits are equal (a missing phone has no digits);
--     3. otherwise, when neither side has a name or an email, they match when both have a company and it is equal;
--     4. otherwise, when neither side has a name, an email or a company, they match when both have a phone and the digits are equal.
--   Boats under one client:
--     1. both have a HIN (case ignored, spaces removed): they match when the HINs are equal, and nothing else is looked at;
--     2. otherwise, when both have a name, make or model, they match when name, make and model are each equal;
--     3. otherwise, when neither side has a HIN, name, make or model, they match when number and year are each equal.
--
-- OUTPUT: a NOTICE with the rows added, and a final result row with the table totals.
-- To preview without keeping anything, run the same file with the last "commit;" changed to "rollback;".
-- ============================================================================
begin;

do $$
begin
  if to_regclass('public.clients') is null or to_regclass('public.client_boats') is null then
    raise exception 'public.clients / public.client_boats not found: apply 20261218000000_saved_clients_schema.sql first';
  end if;
  if to_regclass('public.estimates') is null then
    raise exception 'public.estimates not found';
  end if;
end $$;

-- >>> MATCH FUNCTIONS BEGIN (the test suite extracts this block and runs it on its own)
create or replace function pg_temp.sc_trim(v text) returns text language sql immutable as
  $f$ select regexp_replace(coalesce(v, ''), '^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$', '', 'g') $f$;
create or replace function pg_temp.sc_key(v text) returns text language sql immutable as
  $f$ select lower(pg_temp.sc_trim(v)) $f$;
create or replace function pg_temp.sc_digits(v text) returns text language sql immutable as
  $f$ select regexp_replace(coalesce(v, ''), '[^0-9]', '', 'g') $f$;
create or replace function pg_temp.sc_hin(v text) returns text language sql immutable as
  $f$ select regexp_replace(lower(coalesce(v, '')), '[ \t\n\r\f\v]', '', 'g') $f$;

create or replace function pg_temp.sc_client_match(
  a_company text, a_first text, a_last text, a_phone text, a_email text,
  b_company text, b_first text, b_last text, b_phone text, b_email text) returns boolean language plpgsql immutable as $f$
declare
  ea text := pg_temp.sc_key(a_email);
  eb text := pg_temp.sc_key(b_email);
  fa text := pg_temp.sc_key(a_first);
  la text := pg_temp.sc_key(a_last);
  fb text := pg_temp.sc_key(b_first);
  lb text := pg_temp.sc_key(b_last);
  ca text := pg_temp.sc_key(a_company);
  cb text := pg_temp.sc_key(b_company);
begin
  if ea <> '' and eb <> '' then
    return ea = eb;
  end if;
  if (fa <> '' or la <> '') and (fb <> '' or lb <> '')
     and fa = fb and la = lb and pg_temp.sc_digits(a_phone) = pg_temp.sc_digits(b_phone) then
    return true;
  end if;
  if fa = '' and la = '' and ea = '' and fb = '' and lb = '' and eb = '' then
    if ca <> '' and ca = cb then
      return true;
    end if;
    if ca = '' and cb = '' and pg_temp.sc_digits(a_phone) <> '' and pg_temp.sc_digits(a_phone) = pg_temp.sc_digits(b_phone) then
      return true;
    end if;
  end if;
  return false;
end $f$;

create or replace function pg_temp.sc_boat_match(
  a_name text, a_make text, a_model text, a_number text, a_year text, a_hin text,
  b_name text, b_make text, b_model text, b_number text, b_year text, b_hin text) returns boolean language plpgsql immutable as $f$
declare
  ha text := pg_temp.sc_hin(a_hin);
  hb text := pg_temp.sc_hin(b_hin);
  na text := pg_temp.sc_key(a_name);
  ma text := pg_temp.sc_key(a_make);
  da text := pg_temp.sc_key(a_model);
  nb text := pg_temp.sc_key(b_name);
  mb text := pg_temp.sc_key(b_make);
  db text := pg_temp.sc_key(b_model);
begin
  if ha <> '' and hb <> '' then
    return ha = hb;
  end if;
  if (na <> '' or ma <> '' or da <> '') and (nb <> '' or mb <> '' or db <> '') then
    return na = nb and ma = mb and da = db;
  end if;
  if ha = '' and hb = '' and na = '' and ma = '' and da = '' and nb = '' and mb = '' and db = '' then
    return (pg_temp.sc_key(a_number) <> '' or pg_temp.sc_key(a_year) <> '')
           and pg_temp.sc_key(a_number) = pg_temp.sc_key(b_number) and pg_temp.sc_key(a_year) = pg_temp.sc_key(b_year);
  end if;
  return false;
end $f$;
-- <<< MATCH FUNCTIONS END

create temp table sc_c (
  ord bigserial primary key, id uuid not null default gen_random_uuid(), user_id uuid not null,
  company text not null, first_name text not null, last_name text not null, phone text not null, email text not null,
  is_new boolean not null) on commit drop;
create temp table sc_b (
  ord bigserial primary key, id uuid not null default gen_random_uuid(), client_id uuid not null, user_id uuid not null,
  name text not null, make text not null, model text not null, number text not null, year text not null, hin text not null,
  is_new boolean not null) on commit drop;

insert into sc_c (id, user_id, company, first_name, last_name, phone, email, is_new)
  select id, user_id, coalesce(company, ''), coalesce(first_name, ''), coalesce(last_name, ''), coalesce(phone, ''), coalesce(email, ''), false
    from public.clients order by created_at, id;
insert into sc_b (id, client_id, user_id, name, make, model, number, year, hin, is_new)
  select id, client_id, user_id, coalesce(name, ''), coalesce(make, ''), coalesce(model, ''), coalesce(number, ''), coalesce(year, ''), coalesce(hin, ''), false
    from public.client_boats order by created_at, id;

do $$
declare
  r record;
  cid uuid;
  bid uuid;
  n_clients int;
  n_boats int;
begin
  for r in
    select e.user_id,
           left(pg_temp.sc_trim(e.estimate_data ->> 'clientCompany'), 200) as company,
           left(pg_temp.sc_trim(e.customer_first), 200) as first_name,
           left(pg_temp.sc_trim(e.customer_last), 200) as last_name,
           left(pg_temp.sc_trim(e.customer_phone), 200) as phone,
           left(pg_temp.sc_trim(e.customer_email), 254) as email,
           left(pg_temp.sc_trim(e.boat_name), 200) as b_name,
           left(pg_temp.sc_trim(e.boat_make), 200) as b_make,
           left(pg_temp.sc_trim(e.boat_model), 200) as b_model,
           left(pg_temp.sc_trim(e.estimate_data ->> 'boatNumber'), 200) as b_number,
           left(pg_temp.sc_trim(e.estimate_data ->> 'boatYear'), 200) as b_year,
           left(pg_temp.sc_trim(e.hin), 200) as b_hin
      from public.estimates e
     where e.user_id is not null
     order by e.user_id, e.updated_at desc nulls last, e.id desc
  loop
    continue when r.company = '' and r.first_name = '' and r.last_name = '' and r.phone = '' and r.email = '';

    select c.id into cid from sc_c c
     where c.user_id = r.user_id
       and pg_temp.sc_client_match(c.company, c.first_name, c.last_name, c.phone, c.email,
                                   r.company, r.first_name, r.last_name, r.phone, r.email)
     order by c.ord limit 1;
    if cid is null then
      insert into sc_c (user_id, company, first_name, last_name, phone, email, is_new)
        values (r.user_id, r.company, r.first_name, r.last_name, r.phone, r.email, true) returning id into cid;
    end if;

    continue when r.b_name = '' and r.b_make = '' and r.b_model = '' and r.b_number = '' and r.b_year = '' and r.b_hin = '';

    select b.id into bid from sc_b b
     where b.client_id = cid
       and pg_temp.sc_boat_match(b.name, b.make, b.model, b.number, b.year, b.hin,
                                 r.b_name, r.b_make, r.b_model, r.b_number, r.b_year, r.b_hin)
     order by b.ord limit 1;
    if bid is null then
      insert into sc_b (client_id, user_id, name, make, model, number, year, hin, is_new)
        values (cid, r.user_id, r.b_name, r.b_make, r.b_model, r.b_number, r.b_year, r.b_hin, true);
    end if;
  end loop;

  insert into public.clients (id, user_id, company, first_name, last_name, phone, email)
    select id, user_id, nullif(company, ''), nullif(first_name, ''), nullif(last_name, ''), nullif(phone, ''), nullif(email, '')
      from sc_c where is_new order by ord;
  get diagnostics n_clients = row_count;
  insert into public.client_boats (id, client_id, user_id, name, make, model, number, year, hin)
    select id, client_id, user_id, nullif(name, ''), nullif(make, ''), nullif(model, ''), nullif(number, ''), nullif(year, ''), nullif(hin, '')
      from sc_b where is_new order by ord;
  get diagnostics n_boats = row_count;
  raise notice 'saved clients import: % clients added, % boats added', n_clients, n_boats;
end $$;

commit;

select (select count(*) from public.clients) as clients_total, (select count(*) from public.client_boats) as boats_total;
