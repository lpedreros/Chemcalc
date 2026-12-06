// PROPOSED -- NOT APPLIED. Rehearses 20261205120000_estimate_pdf_renders.sql and rollback.sql on a local PGlite replica (default privileges as on Supabase).
// Uses the PGlite install in ../trello_vault/node_modules. Run: node rehearse_grants.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(new URL('../trello_vault/package.json', import.meta.url));
const { pathToFileURL } = await import('node:url'); const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const mig = readFileSync(new URL('./20261205120000_estimate_pdf_renders.sql', import.meta.url), 'utf8');
const rb = readFileSync(new URL('./rollback.sql', import.meta.url), 'utf8');
const db = new PGlite();
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
create schema auth; create table auth.users (id uuid primary key default gen_random_uuid());   -- stand-in for Supabase's auth.users
insert into auth.users (id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');`);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
await db.exec(mig);
await db.exec(mig);   // idempotent: second run must not error
ok(true, 'migration runs twice without error (column named "view" needs no quoting)');
const T = 'estimate_pdf_renders';
const priv = async (role, p) => (await db.query(`select has_table_privilege('${role}','public.${T}','${p}') as v`)).rows[0].v;
for (const r of ['anon', 'authenticated']) for (const p of ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) ok(!(await priv(r, p)), `${r} has no ${p}`);
for (const p of ['select', 'insert', 'update', 'delete']) ok(await priv('service_role', p), `service_role has ${p}`);
for (const p of ['truncate', 'references', 'trigger']) ok(!(await priv('service_role', p)), `service_role has no ${p} (not granted)`);
ok((await db.query(`select relrowsecurity r from pg_class where relname='${T}'`)).rows[0].r, 'RLS enabled');
ok((await db.query(`select count(*)::int n from pg_policies where tablename='${T}'`)).rows[0].n === 0, 'no policies');
ok((await db.query(`select count(*)::int n from pg_indexes where tablename='${T}'`)).rows[0].n === 3, 'pk + 2 indexes');
for (const r of ['anon', 'authenticated']) {
  await db.exec(`set role ${r}`);
  let denied = false; try { await db.query(`select 1 from public.${T}`); } catch (e) { denied = e.code === '42501'; }
  await db.exec('reset role'); ok(denied, `${r} select is refused with 42501`);
}
await db.exec(`set role service_role`);
await db.query(`insert into public.${T}(user_id, view) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','summary')`);
const row = (await db.query(`select status, ms, created_at is not null as has_ts from public.${T}`)).rows[0];
ok(row.status === 'started' && row.ms === null && row.has_ts, 'service_role can insert/select; status defaults to started, ms to null, created_at to now()');
await db.query(`update public.${T} set status='ok', ms=1200`);
ok(true, 'service_role can update');
const bad = async (sql) => { try { await db.query(sql); return false; } catch (e) { return e.code === '23514' || e.code === '23503'; } };
const U = `'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'`;
ok(await bad(`insert into public.${T}(user_id, view) values (${U},'bogus')`), 'a bad view is rejected (check constraint)');
ok(await bad(`insert into public.${T}(user_id, view, status) values (${U},'summary','bogus')`), 'a bad status is rejected (check constraint)');
ok(await bad(`insert into public.${T}(user_id, view, ms) values (${U},'summary',-1)`), 'ms -1 is rejected');
ok(await bad(`insert into public.${T}(user_id, view, ms) values (${U},'summary',600001)`), 'ms 600001 is rejected');
ok(await bad(`insert into public.${T}(user_id, view) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','summary')`), 'an unknown user_id is rejected (foreign key)');
await db.exec('reset role');
await db.exec(`delete from auth.users`);
ok((await db.query(`select count(*)::int n from public.${T}`)).rows[0].n === 0, 'deleting the user deletes their rows (on delete cascade)');
await db.exec(rb); ok((await db.query(`select to_regclass('public.${T}') t`)).rows[0].t === null, 'rollback drops the table');
console.log(fails ? `FAILED ${fails}` : 'ALL OK');
process.exit(fails ? 1 : 0);
