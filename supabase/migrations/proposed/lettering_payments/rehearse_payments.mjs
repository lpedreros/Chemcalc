// PROPOSED -- NOT APPLIED. Rehearses 20261228120000_lettering_payments.sql and rollback.sql on a local PGlite replica of
// the database after 20261228090000_lettering_orders.sql (default privileges and auth.jwt() as on Supabase). Uses the
// PGlite install in ../trello_vault/node_modules.
// Run: node rehearse_payments.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(new URL('../trello_vault/package.json', import.meta.url));
const { pathToFileURL } = await import('node:url'); const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const first = read('../lettering_orders/20261228090000_lettering_orders.sql');
const mig = read('./20261228120000_lettering_payments.sql');
const rb = read('./rollback.sql');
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
const rows = async (q, p) => (await db.query(q, p)).rows;
const one = async (q, p) => (await rows(q, p))[0];
async function as(role, claims, q, p) {
  await db.exec(`set role ${role}`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [claims ? JSON.stringify(claims) : '']);
  try { return { rows: (await db.query(q, p)).rows }; } catch (e) { return { code: e.code }; } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`); }
}
const OWNER = { app_metadata: { role: 'owner' } }, OTHER = { app_metadata: { provider: 'email' }, user_metadata: { role: 'owner' } };
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const order = (n, over = {}) => JSON.stringify({ id: uid(n), kind: 'order', name: 'A B', email: `c${n}@example.com`, fulfill: 'ship', pieces: [], totals: {}, ...over });
const save = async (o) => (await as('service_role', null, 'select public.lettering_save_order($1::jsonb) r', [o])).rows[0].r;

/* ---------- on top of rows that are already there ---------- */

await db.exec(first);
await save(order(1)); await save(order(2, { kind: 'request', fulfill: 'install' }));
await db.exec(`insert into public.lettering_settings (trello_user, board_id, list_order, list_request, accepted_lists, list_cancelled, label_id)
  values ('${uid(900)}', 'b', 'o', 'r', '{o}', 'c', 'l')`);
const snapshot = async () => JSON.stringify([
  await rows('select id, number, kind, name, email, work_until, done_at, created_at from public.lettering_orders order by number'),
  await rows('select board_id, list_order, list_request, accepted_lists, list_cancelled, label_id from public.lettering_settings'),
]);
const before = await snapshot();
ok(!/\b(drop|delete)\b/i.test(mig), 'the file holds neither "drop" nor "delete"');
await db.exec(mig);
await db.exec(mig);
ok(true, 'the migration runs twice without error');
ok(await snapshot() === before, 'the rows that were there are unchanged');
ok((await one('select count(*) filter (where waiting or pay_token is not null or price_cents is not null or link_count <> 0)::int n from public.lettering_orders')).n === 0, 'and they are not waiting, unpriced, with no link');
ok((await one('select list_sent is null v from public.lettering_settings')).v, 'the list for sent estimates starts empty');

/* ---------- who may do what ---------- */

ok((await one(`select relrowsecurity r from pg_class where relname = 'lettering_payments'`)).r, 'lettering_payments: row level security on');
const privs = async (role) => (await rows(`select p from unnest(array['select','insert','update','delete','truncate']) p where has_table_privilege($1, 'public.lettering_payments', p)`, [role])).map((r) => r.p).join(',');
ok(await privs('anon') === '', 'anon: nothing on lettering_payments');
ok(await privs('authenticated') === 'select', 'authenticated: select only (rows only for the owner)');
ok(await privs('service_role') === 'select,insert,update', 'service_role: select, insert, update');
for (const fn of ['lettering_save_order(jsonb)', 'lettering_mark_paid(uuid, jsonb)']) {
  for (const role of ['anon', 'authenticated']) ok(!(await one(`select has_function_privilege($1, $2, 'execute') v`, [role, 'public.' + fn])).v, `${role} may not run ${fn}`);
  ok((await one(`select has_function_privilege('service_role', $1, 'execute') v`, ['public.' + fn])).v, `service_role runs ${fn}`);
}

/* ---------- the limits ---------- */

const wipe = () => db.exec('delete from public.lettering_orders; delete from public.lettering_payments');
await wipe();
const waiting = (n, over = {}) => order(n, { waiting: true, pay_token: 't' + n, price_cents: 10000, ship_cents: 1500, checked_at: new Date().toISOString(), ...over });
let r = [];
for (let i = 0; i < 10; i++) r.push((await save(waiting(100 + i, { email: 'same@example.com' }))).result);
ok(r.join() === 'new,new,new,new,new,new,new,new,limit,limit', 'waiting orders: 8 for one address');
await wipe(); r = [];
for (let i = 0; i < 10; i++) r.push((await save(waiting(200 + i, { ip_hash: 'net' }))).result);
ok(r.filter((x) => x === 'new').length === 8, 'waiting orders: 8 for one network address');
await wipe(); r = [];
for (let i = 0; i < 45; i++) r.push((await save(waiting(300 + i))).result);
ok(r.filter((x) => x === 'new').length === 40, 'waiting orders: 40 in all');
r = [];
for (let i = 0; i < 15; i++) r.push((await save(order(400 + i))).result);
ok(r.filter((x) => x === 'new').length === 10, 'and the other orders still have their 10');
await wipe();
for (let i = 0; i < 3; i++) await save(order(500 + i, { email: 'x@example.com' }));
ok((await save(order(510, { email: 'x@example.com' }))).result === 'limit', 'three for one address, as before');
ok((await save(waiting(511, { email: 'x@example.com' }))).result === 'new', 'which does not stop a waiting order');

/* ---------- an order that waits ---------- */

await wipe();
await save(waiting(600));
let o = await one('select waiting, work_until::text w, price_cents::int p, ship_cents::int s, pay_token, checked_at is not null c from public.lettering_orders');
ok(o.waiting && o.w === 'infinity' && o.p === 10000 && o.s === 1500 && o.pay_token === 't600' && o.c, 'saved as waiting, with its price and token, claimed until forever');
ok((await as('service_role', null, 'select public.lettering_claim($1::uuid, 300) r', [uid(600)])).rows[0].r === false, 'lettering_claim does not hand it out');

/* ---------- marking a payment ---------- */

const pay = async (orderId, over = {}) => {
  const row = { order_id: orderId, part: 'full', how: 'stripe', mode: 'live', amount: 10000, shipping: 1500, state: 'open', ...over };
  return (await as('service_role', null, `insert into public.lettering_payments (${Object.keys(row).join()}) values (${Object.keys(row).map((_, i) => '$' + (i + 1))}) returning id`, Object.values(row)));
};
const mark = async (id, facts = {}) => (await as('service_role', null, 'select public.lettering_mark_paid($1::uuid, $2::jsonb) r', [id, JSON.stringify(facts)])).rows[0].r;
const paymentRow = (id) => one('select state, problem, tax::int, total::int, payment_intent, told_at is not null told, paid_at is not null paid from public.lettering_payments where id = $1', [id]);
const p1 = (await pay(uid(600))).rows[0].id;
ok((await pay(uid(600))).code === '23505', 'one open payment for an order: a second is refused');
const a = await mark(p1, { tax: 748, total: 12248, payment_intent: 'pi_1', ship_to: { name: 'N', city: 'C' } });
const b = await mark(p1, { tax: 1, total: 1 });
ok(a.result === 'first' && a.starts === true && b.result === 'again', '"first" once, then "again"');
let p = await paymentRow(p1);
ok(p.state === 'paid' && p.tax === 748 && p.total === 12248 && p.payment_intent === 'pi_1' && p.told && p.paid, 'tax, total, payment id and time are saved; the order\'s own email tells the shop');
o = await one('select waiting, work_until, ship_to ->> \'city\' city, due_part from public.lettering_orders');
ok(!o.waiting && o.work_until === null && o.city === 'C' && o.due_part === null, 'the order stops waiting and gets the ship-to address');
ok((await mark(uid(999))).result === 'missing', 'an unknown payment: "missing"');
const p2 = (await pay(uid(600))).rows[0].id;
const twice = await mark(p2);
ok(twice.result === 'check' && twice.problem === 'this part was already paid' && twice.starts === false, 'the same part again: "check"');
ok((await mark(p2)).result === 'again', 'and only once');

await wipe();
await save(waiting(601));
const part = (await pay(uid(601), { part: 'other', how: 'cash', amount: 5000, shipping: 0 })).rows[0].id;
const some = await mark(part);
ok(some.result === 'first' && some.starts === false && (await one('select waiting from public.lettering_orders')).waiting, 'part of the price: the order goes on waiting');
ok((await paymentRow(part)).told === false, 'and the shop is still to be told');
const rest = (await pay(uid(601), { part: 'balance', how: 'cash', amount: 6500, shipping: 0 })).rows[0].id;
ok((await mark(rest)).starts === true, 'the rest: its steps start');
const more = (await pay(uid(601), { part: 'other', amount: 1, shipping: 0 })).rows[0].id;
ok((await mark(more)).problem === 'it is more than what was left to pay', 'a cent more: "check"');

await wipe();
await save(waiting(602));
await db.exec(`update public.lettering_orders set cancelled_at = now()`);
const late = (await pay(uid(602))).rows[0].id;
ok((await mark(late)).problem === 'the order is cancelled' && (await one('select waiting from public.lettering_orders')).waiting, 'a cancelled order: "check", nothing else');
const gone = (await pay(uid(999))).rows[0].id;
ok((await mark(gone)).problem === 'the order is not there any more', 'an order that is gone: "check"');
await db.exec('delete from public.lettering_payments; update public.lettering_orders set cancelled_at = null');
const bad = (await pay(uid(602))).rows[0].id;
ok((await mark(bad, { problem: 'the amount is wrong', tax: 0, total: 5 })).result === 'check' && (await paymentRow(bad)).total === 5, 'a difference the function found: "check"');
await db.exec(`update public.lettering_payments set state = 'expired' where id = '${bad}'; update public.lettering_payments set problem = null`);
ok((await mark(bad)).result === 'first', 'a session that was closed and paid all the same is still marked');

/* ---------- who reads ---------- */

const seen = async (role, claims) => (await as(role, claims, 'select count(*)::int n from public.lettering_payments'));
ok((await seen('authenticated', OWNER)).rows[0].n === 1, 'the owner reads the payments');
ok((await seen('authenticated', OTHER)).rows[0].n === 0, 'another account sees none, whatever its user_metadata says');
ok((await seen('anon', null)).code === '42501', 'a visitor may not look');
ok((await as('authenticated', OWNER, `update public.lettering_payments set state = 'open'`)).code === '42501', 'not even the owner writes them from the browser');
ok((await as('authenticated', OWNER, `delete from public.lettering_payments`)).code === '42501', 'nor removes them');
ok((await as('authenticated', OWNER, 'delete from public.lettering_orders returning id')).rows.length === 1 && (await seen('authenticated', OWNER)).rows[0].n === 1, 'an order the owner deletes leaves its payments');

/* ---------- back ---------- */

await db.exec(rb);
await db.exec(rb);
ok((await one(`select to_regclass('public.lettering_payments') is null v`)).v, 'the rollback removes the payments table, and runs twice');
ok((await one(`select count(*)::int n from information_schema.columns where table_name = 'lettering_orders' and column_name in ('pay_token','price_cents','ship_cents','ship_to','checked_at','waiting','due_part','linked_at','link_count')`)).n === 0, 'and the new columns');
await db.exec('delete from public.lettering_orders');
r = [];
for (let i = 0; i < 12; i++) r.push((await save(order(700 + i, { waiting: true }))).result);
ok(r.filter((x) => x === 'new').length === 10, 'and the save function counts as before');
await db.exec(mig);
ok(true, 'the migration applies again after the rollback');

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
