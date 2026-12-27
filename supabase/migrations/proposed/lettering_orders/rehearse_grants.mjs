// PROPOSED -- NOT APPLIED. Rehearses 20261228090000_lettering_orders.sql and rollback.sql on a local PGlite replica
// (default privileges and auth.jwt() as on Supabase). Uses the PGlite install in ../trello_vault/node_modules.
// Run: node rehearse_grants.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(new URL('../trello_vault/package.json', import.meta.url));
const { pathToFileURL } = await import('node:url'); const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const mig = readFileSync(new URL('./20261228090000_lettering_orders.sql', import.meta.url), 'utf8');
const rb = readFileSync(new URL('./rollback.sql', import.meta.url), 'utf8');
const db = new PGlite();
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create schema auth; grant usage on schema auth to anon, authenticated, service_role;
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;`);
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const TABLES = ['lettering_orders', 'lettering_colors', 'lettering_stock_changes', 'lettering_settings'];
const rows = async (q, p) => (await db.query(q, p)).rows;
const one = async (q, p) => (await rows(q, p))[0];
// runs a statement as a role, with the sign-in claims it would carry
async function as(role, claims, q, p) {
  await db.exec(`set role ${role}`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [claims ? JSON.stringify(claims) : '']);
  try { return { rows: (await db.query(q, p)).rows }; } catch (e) { return { code: e.code }; } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`); }
}
const OWNER = { app_metadata: { role: 'owner' } }, OTHER = { app_metadata: { provider: 'email' }, user_metadata: { role: 'owner' } };

await db.exec(mig);
await db.exec(mig);
ok(true, 'migration runs twice without error');
for (const t of TABLES) {
  ok((await one(`select relrowsecurity r from pg_class where relname = $1`, [t])).r, `${t}: row level security on`);
  for (const p of ['select', 'insert', 'update', 'delete']) ok(!(await one(`select has_table_privilege('anon', 'public.${t}', '${p}') v`)).v, `anon has no ${p} on ${t}`);
}
const privs = async (role, t) => (await rows(`select p from unnest(array['select','insert','update','delete','truncate']) p where has_table_privilege($1, 'public.' || $2, p)`, [role, t])).map((r) => r.p).join();
for (const [t, service, signed] of [['lettering_orders', 'select,update', 'select,delete'], ['lettering_colors', 'select', 'select'], ['lettering_stock_changes', 'select', 'select'], ['lettering_settings', 'select', 'select,insert,update']]) {
  ok(await privs('service_role', t) === service, `service_role on ${t}: ${service}`);
  ok(await privs('authenticated', t) === signed, `authenticated on ${t}: ${signed} (rows only for the owner)`);
}

const order = (n, over = {}) => JSON.stringify({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind: 'order', name: 'A B', email: `c${n}@example.com`, fulfill: 'ship', pieces: [], totals: {}, confirmed_sizes: null, ip_hash: 'ip' + n, ...over });
const save = async (o) => (await as('service_role', null, 'select public.lettering_save_order($1::jsonb) r', [o])).rows[0].r;
const wipe = () => db.exec('delete from public.lettering_orders');
let r = await save(order(1));
ok(r.result === 'new' && r.number === 1001 && r.kind === 'order', 'first order is number 1001');
ok((await save(order(1))).result === 'same' && (await save(order(1))).number === 1001, 'the same id gives the same number');
ok((await one('select count(*)::int n from public.lettering_orders')).n === 1, 'and no second row');
ok((await one('select confirmed_sizes is null v from public.lettering_orders')).v, 'no confirmed sizes is stored as null');
await wipe();
const results = [];
for (let i = 0; i < 20; i++) results.push((await save(order(100 + i))).result);
ok(results.filter((x) => x === 'new').length === 10 && results.slice(10).every((x) => x === 'limit'), '20 orders: 10 saved, then the site limit');
await wipe();
const byEmail = [];
for (let i = 0; i < 5; i++) byEmail.push((await save(order(200 + i, { email: i % 2 ? 'Same@Example.com' : 'same@example.com' }))).result);
ok(byEmail.join() === 'new,new,new,limit,limit', 'three for one email address, whatever its capitals');
await wipe();
const byIp = [];
for (let i = 0; i < 6; i++) byIp.push((await save(order(300 + i, { ip_hash: 'one' }))).result);
ok(byIp.join() === 'new,new,new,new,limit,limit', 'four for one network address');
ok((await save(order(399, { ip_hash: null }))).result === 'new', 'no network address: not counted for one');
await db.exec(`update public.lettering_orders set created_at = now() - interval '25 hours'`);
ok((await save(order(400, { ip_hash: 'one' }))).result === 'new', 'the limits are over any 24 hours');
await db.exec(`update public.lettering_orders set created_at = now() - interval '31 days' where id <> '00000000-0000-4000-8000-000000000400'`);
await save(order(401));
ok((await one(`select count(*) filter (where ip_hash is not null)::int n from public.lettering_orders where created_at < now() - interval '30 days'`)).n === 0, 'network address hashes are cleared after 30 days');
await wipe();

await save(order(500));
const ID = '00000000-0000-4000-8000-000000000500';
const call = async (fn, args, role = 'service_role', claims = null) => as(role, claims, `select public.${fn} r`, args);
ok((await call('lettering_claim($1, 170)', [ID])).rows[0].r === true && (await call('lettering_claim($1, 170)', [ID])).rows[0].r === false, 'one worker holds an order at a time');
await db.exec(`update public.lettering_orders set work_until = now() - interval '1 second'`);
ok((await call('lettering_claim($1, 170)', [ID])).rows[0].r === true, 'a lapsed hold is taken again');

await call(`lettering_stock(220, 'Navy', 'roll', 10)`, []);
const lines = JSON.stringify([{ film: 220, color: 'Navy', feet: 2.4 }, { film: 225, color: 'White', feet: 3 }]);
const take = async () => (await call('lettering_take_vinyl($1, $2::jsonb)', [ID, lines])).rows[0].r;
let t1 = await take(), t2 = await take();
ok(t1.lines.map((l) => `${l.color} ${l.left}`).join() === 'Navy 7.6,White -3', 'vinyl comes off, a new color ends below zero');
ok(JSON.stringify(t2.lines) === JSON.stringify(t1.lines) && (await one(`select feet_left::float f from public.lettering_colors where color='Navy'`)).f === 7.6, 'a second take changes nothing');
ok((await one(`select count(*)::int n from public.lettering_stock_changes where kind='order'`)).n === 2, 'each take is in the changes');
const cancel = async () => (await call('lettering_cancel_order($1)', [ID])).rows[0].r;
const c1 = await cancel(), c2 = await cancel();
ok(c1.returned_at && c2.returned_at === c1.returned_at, 'cancel marks what was put back');
ok((await one(`select string_agg(feet_left::float::text, ',' order by color) v from public.lettering_colors`)).v === '10,0', 'cancel gives back exactly what was taken, once');
await save(order(501));
const ID2 = '00000000-0000-4000-8000-000000000501';
await call('lettering_cancel_order($1)', [ID2]);
ok((await call('lettering_take_vinyl($1, $2::jsonb)', [ID2, lines])).rows[0].r.taken_at === null, 'nothing comes off a cancelled order');

const stock = (role, claims, args) => as(role, claims, `select public.lettering_stock(${args}) r`);
ok((await stock('authenticated', OWNER, `220, 'Navy', 'other', 1.5`)).rows[0].r.left === 8.5, 'owner: used on another job');
ok((await stock('authenticated', OWNER, `220, 'Navy', 'measured', 4`)).rows[0].r.left === 4, 'owner: set what is left');
ok((await stock('authenticated', OWNER, `651, 'Red', 'roll', 150, 24, 10`)).rows[0].r.left === 150, 'owner: add a roll of a new color with its width and reorder point');
ok((await stock('authenticated', OTHER, `220, 'Navy', 'roll', 5`)).code === '42501', 'another account may not change stock, even with user_metadata.role');
ok((await stock('anon', null, `220, 'Navy', 'roll', 5`)).code === '42501', 'anon may not change stock');
ok((await stock('authenticated', OWNER, `220, 'Navy', 'order', 5`)).code === '22023' && (await stock('authenticated', OWNER, `220, 'Navy', 'roll', -5`)).code === '22023', 'only the three changes, with a sensible number');
for (const role of ['anon', 'authenticated']) for (const q of ['lettering_save_order($1::jsonb)', 'lettering_cancel_order($1)']) {
  const res = await as(role, OWNER, `select public.${q} r`, [q.includes('jsonb') ? order(600) : ID]);
  ok(res.code === '42501', `${role} may not call ${q.split('(')[0]}`);
}
for (const t of TABLES) ok((await as('anon', null, `select 1 from public.${t}`)).code === '42501', `anon cannot read ${t}`);
ok((await as('authenticated', OTHER, 'select id from public.lettering_orders')).rows.length === 0 && (await as('authenticated', OTHER, 'select 1 from public.lettering_colors')).rows.length === 0, 'another account sees no rows');
ok((await as('authenticated', OWNER, 'select id from public.lettering_orders')).rows.length === 2 && (await as('authenticated', OWNER, 'select 1 from public.lettering_stock_changes')).rows.length > 0, 'the owner sees orders and changes');
await as('authenticated', OTHER, 'delete from public.lettering_orders');
ok((await one('select count(*)::int n from public.lettering_orders')).n === 2, 'another account deletes nothing');
await as('authenticated', OWNER, 'delete from public.lettering_orders where id = $1', [ID2]);
ok((await one('select count(*)::int n from public.lettering_orders')).n === 1, 'the owner deletes an order');
const put = `insert into public.lettering_settings (trello_user, board_id, list_order, list_request, accepted_lists, list_cancelled) values ('00000000-0000-4000-8000-00000000000a', 'b', 'o', 'r', array['o'], 'c')`;
ok((await as('authenticated', OTHER, put)).code === '42501' && !(await as('authenticated', OWNER, put)).code, 'only the owner writes the settings');
ok((await as('service_role', null, 'select board_id from public.lettering_settings')).rows.length === 1, 'the function reads the settings');

await db.exec(rb);
for (const t of TABLES) ok((await one(`select to_regclass('public.${t}') t`)).t === null, `rollback drops ${t}`);
ok((await one(`select count(*)::int n from pg_proc where proname like 'lettering%'`)).n === 0 && (await one(`select to_regclass('public.lettering_number') t`)).t === null, 'rollback drops the functions and the sequence');
console.log(fails ? `FAILED ${fails} of ${checks}` : `ALL OK (${checks} checks)`);
process.exit(fails ? 1 : 0);
