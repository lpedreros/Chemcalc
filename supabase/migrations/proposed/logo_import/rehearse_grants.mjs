// Rehearses (the migration is applied; this file stays as its rehearsal) 20261206202348_logo_import.sql and rollback.sql on a local PGlite replica (default privileges as on Supabase).
// profiles is a STAND-IN with the live grant shape (column SELECT + 17 column UPDATEs for `authenticated`, REFERENCES for `anon`, no table-level SELECT/UPDATE);
// storage.buckets / storage.objects are STAND-INS too, with a copy of the live delete-guard trigger on buckets. Bucket behaviour on the real project is NOT verified here.
// Uses the PGlite install in ../trello_vault/node_modules. Run: node rehearse_grants.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(new URL('../trello_vault/package.json', import.meta.url));
const { pathToFileURL } = await import('node:url'); const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const mig = readFileSync(new URL('../../20261206202348_logo_import.sql', import.meta.url), 'utf8');
const rb = readFileSync(new URL('./rollback.sql', import.meta.url), 'utf8');
const db = new PGlite();
const UPD = ['biz_address','biz_custom_terms','biz_email','biz_logo_url','biz_name','biz_phone','biz_prefix','biz_tagline','biz_website','company_name','estimate_prefix','full_name','logo_url','trello_board_id','trello_board_name','trello_list_id','trello_list_name'];
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
create schema auth; create table auth.users (id uuid primary key default gen_random_uuid());
insert into auth.users (id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
-- profiles stand-in, grants shaped like the live ones (Sentinel Verified: column SELECT, 17 column UPDATEs, anon REFERENCES only)
create table public.profiles (id uuid primary key references auth.users(id), tier text, subscription_status text, trello_api_key text, trello_token text, ${UPD.map((c) => c + ' text').join(', ')});   -- the two trello secret columns have NO grant to authenticated, as live
revoke all on table public.profiles from anon, authenticated;
grant references on table public.profiles to anon;
grant select (id, tier, subscription_status, ${UPD.join(', ')}) on public.profiles to authenticated;
grant update (${UPD.join(', ')}) on public.profiles to authenticated;
insert into public.profiles (id, tier) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'pro');
-- storage stand-in, with a copy of the live guard trigger that refuses a direct delete on buckets (42501) unless the setting is 'true'
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text);
create function storage.protect_delete() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('storage.allow_delete_query', true), 'false') <> 'true' then
    raise exception 'Direct deletion from storage tables is not allowed. Use the Storage API instead.' using hint = 'This prevents accidental data loss from orphaned objects.', errcode = '42501';
  end if;
  return null;
end $$;
create trigger protect_buckets_delete before delete on storage.buckets for each statement execute function storage.protect_delete();
create trigger protect_objects_delete before delete on storage.objects for each statement execute function storage.protect_delete();`);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const U = `'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'`;
const code = async (role, sql) => { await db.exec(`set role ${role}`); try { await db.query(sql); return 'ok'; } catch (e) { return e.code || e.message; } finally { await db.exec('reset role'); } };
const COPY = ['biz_logo_copy_url', 'biz_logo_copy_source', 'biz_logo_copied_at'];
const GOOD = 'https://x.supabase.co/storage/v1/object/public/business-logos/aaaaaaaa/logo-0123456789abcdef.png';

for (let run = 1; run <= 2; run++) {
  await db.exec(mig);
  ok(true, `migration run ${run} without error (the second run proves it is idempotent)`);
}
const T = 'logo_import_log';
const priv = async (role, p, rel = 'public.' + T) => (await db.query(`select has_table_privilege('${role}','${rel}','${p}') as v`)).rows[0].v;

// a) profiles
for (const c of COPY) {
  ok((await db.query(`select has_column_privilege('authenticated','public.profiles','${c}','select') v`)).rows[0].v, `authenticated has column SELECT on ${c}`);
  ok(!(await db.query(`select has_column_privilege('authenticated','public.profiles','${c}','update') v`)).rows[0].v, `authenticated has NO column UPDATE on ${c}`);
  ok(!(await db.query(`select has_column_privilege('authenticated','public.profiles','${c}','insert') v`)).rows[0].v, `authenticated has NO column INSERT on ${c}`);
  for (const p of ['select', 'update', 'insert']) ok(!(await db.query(`select has_column_privilege('anon','public.profiles','${c}','${p}') v`)).rows[0].v, `anon has no ${p} on ${c}`);
  ok((await code('authenticated', `update public.profiles set ${c} = null where id = ${U}`)) === '42501', `authenticated UPDATE of ${c} is refused with 42501`);
  ok((await code('anon', `select ${c} from public.profiles`)) === '42501', `anon SELECT of ${c} is refused with 42501`);
  ok((await code('anon', `update public.profiles set ${c} = null where id = ${U}`)) === '42501', `anon UPDATE of ${c} is refused with 42501`);
}
ok((await code('authenticated', `update public.profiles set biz_logo_copy_url = null, biz_logo_copy_source = null, biz_logo_copied_at = null where id = ${U}`)) === '42501', 'authenticated cannot update all three together either (42501)');
ok((await code('authenticated', `update public.profiles set biz_logo_url = 'https://a.example/l.png' where id = ${U}`)) === 'ok', 'authenticated can still update biz_logo_url (as before)');
ok((await code('authenticated', `select biz_logo_copy_url, biz_logo_copy_source, biz_logo_copied_at from public.profiles`)) === 'ok', 'authenticated can read the three columns');
ok((await code('authenticated', `select biz_logo_url, tier from public.profiles`)) === 'ok', 'authenticated can still read its existing columns');
ok((await code('authenticated', `select * from public.profiles`)) === '42501', 'select * is still refused for authenticated (no table-level SELECT was added)');
ok(!(await priv('authenticated', 'update', 'public.profiles')) && !(await priv('authenticated', 'select', 'public.profiles')), 'authenticated still has no table-level SELECT or UPDATE on profiles');
ok((await db.query(`select count(*)::int n from information_schema.column_privileges where table_name = 'profiles' and grantee = 'authenticated' and privilege_type = 'UPDATE'`)).rows[0].n === 17, 'authenticated has column UPDATE on exactly 17 columns (unchanged)');
ok((await code('service_role', `update public.profiles set biz_logo_copy_url = '${GOOD}', biz_logo_copy_source = 'https://a.example/l.png', biz_logo_copied_at = now() where id = ${U}`)) === 'ok', 'service_role can write the three columns');
ok((await code('service_role', `update public.profiles set biz_logo_copy_url = null, biz_logo_copy_source = null, biz_logo_copied_at = null where id = ${U}`)) === 'ok', 'service_role can null them again');

// constraints (as service_role, which can write)
const bad = async (set) => (await code('service_role', `update public.profiles set ${set} where id = ${U}`)) === '23514';
ok(await bad(`biz_logo_copy_url = 'https://evil.example/logo.png', biz_logo_copy_source = 's', biz_logo_copied_at = now()`), 'a copy_url that is not a business-logos address is rejected');
ok(await bad(`biz_logo_copy_url = '${GOOD}'`), 'a copy_url without a source and a time is rejected');
ok(await bad(`biz_logo_copy_source = 's'`), 'a source alone is rejected');
ok(await bad(`biz_logo_copied_at = now()`), 'a time alone is rejected');
ok(await bad(`biz_logo_copy_url = '${GOOD}' || repeat('a', 600), biz_logo_copy_source = 's', biz_logo_copied_at = now()`), 'a copy_url over 600 characters is rejected');
ok(await bad(`biz_logo_copy_url = '${GOOD}', biz_logo_copy_source = repeat('a', 2001), biz_logo_copied_at = now()`), 'a source over 2000 characters is rejected');
ok((await code('service_role', `update public.profiles set biz_logo_copy_url = '${GOOD}', biz_logo_copy_source = repeat('a', 2000), biz_logo_copied_at = now() where id = ${U}`)) === 'ok', 'a source of exactly 2000 characters is accepted');
ok((await code('service_role', `update public.profiles set biz_logo_copy_url = null, biz_logo_copy_source = null, biz_logo_copied_at = null where id = ${U}`)) === 'ok', 'reset');

// b) bucket
const bk = (await db.query(`select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'business-logos'`)).rows;
ok(bk.length === 1 && bk[0].public === true && Number(bk[0].file_size_limit) === 500000 && bk[0].allowed_mime_types.join(',') === 'image/png,image/jpeg,image/gif,image/webp', 'bucket business-logos: public, 500000 bytes, PNG/JPEG/GIF/WebP only');
ok((await db.query(`select count(*)::int n from pg_policies where schemaname = 'storage'`)).rows[0].n === 0, 'no policy was created on the stand-in storage.objects (or any storage table)');
await db.exec(`update storage.buckets set public = false, file_size_limit = 1, allowed_mime_types = array['image/svg+xml'] where id = 'business-logos'`);
await db.exec(mig);
const bk2 = (await db.query(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'business-logos'`)).rows[0];
ok(bk2.public === true && Number(bk2.file_size_limit) === 500000 && bk2.allowed_mime_types.join(',') === 'image/png,image/jpeg,image/gif,image/webp', 'a third run puts a drifted bucket back (on conflict do update)');

// c) the log table
for (const r of ['anon', 'authenticated']) for (const p of ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) ok(!(await priv(r, p)), `${r} has no ${p} on ${T}`);
for (const p of ['select', 'insert', 'update', 'delete']) ok(await priv('service_role', p), `service_role has ${p} on ${T}`);
for (const p of ['truncate', 'references', 'trigger']) ok(!(await priv('service_role', p)), `service_role has no ${p} on ${T} (not granted)`);
ok((await db.query(`select relrowsecurity r from pg_class where relname='${T}'`)).rows[0].r, `RLS enabled on ${T}`);
ok((await db.query(`select count(*)::int n from pg_policies where tablename='${T}'`)).rows[0].n === 0, `no policies on ${T}`);
ok((await db.query(`select count(*)::int n from pg_indexes where tablename='${T}'`)).rows[0].n === 3, 'pk + 2 indexes');
for (const r of ['anon', 'authenticated']) {
  ok((await code(r, `select 1 from public.${T}`)) === '42501', `${r} select on ${T} is refused with 42501`);
  ok((await code(r, `insert into public.${T}(user_id) values (${U})`)) === '42501', `${r} insert on ${T} is refused with 42501`);
}
ok((await code('service_role', `insert into public.${T}(user_id, reason) values (${U}, 'bad_address')`)) === 'ok', 'service_role can insert (status defaults to started)');
ok((await db.query(`select status, reason, created_at is not null as ts from public.${T}`)).rows[0].status === 'started', 'status defaults to started and created_at to now()');
ok((await code('service_role', `update public.${T} set status = 'failed', reason = 'timeout'`)) === 'ok', 'service_role can update');
const badRow = async (sql) => { const c = await code('service_role', sql); return c === '23514' || c === '23503'; };
ok(await badRow(`insert into public.${T}(user_id, status) values (${U}, 'bogus')`), 'a bad status is rejected');
ok(await badRow(`insert into public.${T}(user_id, reason) values (${U}, repeat('a', 41))`), 'a reason over 40 characters is rejected');
ok(await badRow(`insert into public.${T}(user_id) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')`), 'an unknown user_id is rejected (foreign key)');
ok((await code('service_role', `delete from public.${T}`)) === 'ok', 'service_role can delete');

// rollback, with the live delete guard in place
ok((await code('service_role', `delete from storage.buckets where id = 'business-logos'`)) === '42501', 'the stand-in guard refuses a direct bucket delete (42501), as the live trigger does');
await db.exec(`insert into storage.objects (bucket_id, name) values ('business-logos', 'aaaaaaaa/logo-0123456789abcdef.png')`);
await db.exec(rb);
ok((await db.query(`select count(*)::int n from storage.buckets where id = 'business-logos'`)).rows[0].n === 1, 'rollback keeps the bucket while it still holds an object');
ok((await db.query(`select to_regclass('public.${T}') t`)).rows[0].t === null, 'rollback drops the log table');
ok((await db.query(`select count(*)::int n from information_schema.columns where table_name = 'profiles' and column_name like 'biz_logo_cop%'`)).rows[0].n === 0, 'rollback drops the three profiles columns');
ok((await db.query(`select count(*)::int n from pg_constraint where conname like 'profiles_biz_logo_copy%'`)).rows[0].n === 0, 'rollback drops the three constraints');
await db.exec(`select set_config('storage.allow_delete_query','true',false); delete from storage.objects; select set_config('storage.allow_delete_query','false',false);`);
await db.exec(rb);
ok((await db.query(`select count(*)::int n from storage.buckets where id = 'business-logos'`)).rows[0].n === 0, 'rollback removes the bucket once it is empty (the guard setting is set inside the script)');
ok((await db.query(`select current_setting('storage.allow_delete_query', true) v`)).rows[0].v !== 'true', 'the guard setting was transaction-local (not left on)');
await db.exec(rb);
ok(true, 'rollback run twice without error');
ok((await db.query(`select count(*)::int n from information_schema.column_privileges where table_name = 'profiles' and grantee = 'authenticated' and privilege_type = 'UPDATE'`)).rows[0].n === 17, 'after rollback authenticated still has exactly the 17 column UPDATEs');
await db.exec(mig);
ok(true, 'the migration applies again after a rollback');
console.log(fails ? `FAILED ${fails}` : 'ALL OK');
process.exit(fails ? 1 : 0);
