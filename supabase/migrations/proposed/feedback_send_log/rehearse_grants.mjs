// PROPOSED -- NOT APPLIED. Rehearses 20261227120000_feedback_send_log.sql and rollback.sql on a local PGlite replica (default privileges as on Supabase).
// Uses the PGlite install in ../trello_vault/node_modules. Run: node rehearse_grants.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(new URL('../trello_vault/package.json', import.meta.url));
const { pathToFileURL } = await import('node:url'); const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const mig = readFileSync(new URL('./20261227120000_feedback_send_log.sql', import.meta.url), 'utf8');
const rb = readFileSync(new URL('./rollback.sql', import.meta.url), 'utf8');
const db = new PGlite();
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
await db.exec(mig);
await db.exec(mig);   // idempotent: second run must not error
ok(true, 'migration runs twice without error');
const priv = async (role, p) => (await db.query(`select has_table_privilege('${role}','public.feedback_send_log','${p}') as v`)).rows[0].v;
for (const r of ['anon', 'authenticated']) for (const p of ['select', 'insert', 'update', 'delete']) ok(!(await priv(r, p)), `${r} has no ${p}`);
for (const p of ['select', 'insert', 'delete']) ok(await priv('service_role', p), `service_role has ${p}`);
ok(!(await priv('service_role', 'update')), 'service_role has no update (not granted)');
ok((await db.query(`select relrowsecurity r from pg_class where relname='feedback_send_log'`)).rows[0].r, 'RLS enabled');
ok((await db.query(`select count(*)::int n from pg_policies where tablename='feedback_send_log'`)).rows[0].n === 0, 'no policies');
ok((await db.query(`select count(*)::int n from pg_indexes where tablename='feedback_send_log'`)).rows[0].n === 3, 'pk + 2 indexes');
const cols = (await db.query(`select string_agg(column_name, ',' order by ordinal_position) c from information_schema.columns where table_name='feedback_send_log'`)).rows[0].c;
ok(cols === 'id,created_at,account_hash', 'the columns are id, created_at and account_hash only');
// the actual access paths, as each role
for (const r of ['anon', 'authenticated']) {
  for (const q of ['select 1 from public.feedback_send_log', 'insert into public.feedback_send_log default values', 'delete from public.feedback_send_log']) {
    await db.exec(`set role ${r}`);
    let denied = false; try { await db.query(q); } catch (e) { denied = e.code === '42501'; }
    await db.exec('reset role'); ok(denied, `${r} ${q.split(' ')[0]} is refused with 42501`);
  }
}
await db.exec(`set role service_role`);
await db.query(`insert into public.feedback_send_log default values`);
await db.query(`insert into public.feedback_send_log(account_hash) values ('h')`);
const n = (await db.query('select count(*) filter (where account_hash is null)::int v, count(*) filter (where account_hash is not null)::int a from public.feedback_send_log')).rows[0];
await db.query(`delete from public.feedback_send_log where account_hash is null`);
const left = (await db.query('select count(*)::int n from public.feedback_send_log')).rows[0].n;
await db.exec('reset role'); ok(n.v === 1 && n.a === 1 && left === 1, 'service_role can insert, select and delete; a visitor row has no account hash');
await db.exec(rb); ok((await db.query(`select to_regclass('public.feedback_send_log') t`)).rows[0].t === null, 'rollback drops the table');
console.log(fails ? `FAILED ${fails}` : 'ALL OK');
process.exit(fails ? 1 : 0);
