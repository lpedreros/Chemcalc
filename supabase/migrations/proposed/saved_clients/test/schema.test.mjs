// PROPOSED -- NOT APPLIED. Rehearsal of 20261218000000_saved_clients_schema.sql on the PGlite replica.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseDb, runScript, asRole, rows, SCHEMA, ROLLBACK, USERS } from './helpers.mjs';

const A = USERS.a, B = USERS.b;
const as = (db, role, sub, fn) => asRole(db, role, fn, sub);
async function failsWith(promise, pattern) {
  await assert.rejects(promise, (e) => { assert.match(String(e.message), pattern); return true; });
}
async function mkClient(db, user, f = 'Jane') {
  return (await as(db, 'authenticated', user, (tx) => tx.query(`insert into public.clients (first_name, email) values ($1, $2) returning id`, [f, f + '@x.test']))).rows[0].id;
}

test('the schema applies, twice, and leaves anon with nothing and authenticated with the four row privileges', async () => {
  const db = await baseDb();
  const again = await runScript(db, SCHEMA);
  assert.ok(again.ok, again.message);
  for (const t of ['clients', 'client_boats']) {
    const r = (await rows(db, `select has_table_privilege('anon','public.${t}','select') s, has_table_privilege('anon','public.${t}','insert') i,
      has_table_privilege('anon','public.${t}','update') u, has_table_privilege('anon','public.${t}','delete') d,
      has_table_privilege('authenticated','public.${t}','select') as_, has_table_privilege('authenticated','public.${t}','insert') ai,
      has_table_privilege('authenticated','public.${t}','update') au, has_table_privilege('authenticated','public.${t}','delete') ad`))[0];
    assert.deepEqual([r.s, r.i, r.u, r.d], [false, false, false, false], t + ' anon');
    assert.deepEqual([r.as_, r.ai, r.au, r.ad], [true, true, true, true], t + ' authenticated');
    assert.equal((await rows(db, `select count(*)::int n from pg_policies where tablename = $1`, [t]))[0].n, 4);
    assert.equal((await rows(db, `select count(*)::int n from pg_policies where tablename = $1 and roles <> '{authenticated}'`, [t]))[0].n, 0, 'every policy is for authenticated only');
  }
});

test('anon cannot read or write either table', async () => {
  const db = await baseDb();
  await mkClient(db, A);
  await failsWith(as(db, 'anon', null, (tx) => tx.query('select * from public.clients')), /permission denied/);
  await failsWith(as(db, 'anon', null, (tx) => tx.query('select * from public.client_boats')), /permission denied/);
  await failsWith(as(db, 'anon', null, (tx) => tx.query(`insert into public.clients (first_name) values ('x')`)), /permission denied/);
});

test('a user reads only their own clients and boats; the user id defaults to the signed-in user', async () => {
  const db = await baseDb();
  const ca = await mkClient(db, A, 'Ann'), cb = await mkClient(db, B, 'Bea');
  await as(db, 'authenticated', A, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1, $2)', [ca, 'A boat']));
  await as(db, 'authenticated', B, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1, $2)', [cb, 'B boat']));
  const seenA = await as(db, 'authenticated', A, async (tx) => ({ c: (await tx.query('select first_name, user_id from public.clients')).rows, b: (await tx.query('select name from public.client_boats')).rows }));
  assert.deepEqual(seenA.c.map((r) => r.first_name), ['Ann']);
  assert.equal(seenA.c[0].user_id, A);
  assert.deepEqual(seenA.b.map((r) => r.name), ['A boat']);
  const seenB = await as(db, 'authenticated', B, async (tx) => (await tx.query('select first_name from public.clients')).rows);
  assert.deepEqual(seenB.map((r) => r.first_name), ['Bea']);
});

test("A cannot change or delete B's clients or boats (zero rows touched), and cannot insert a row for B", async () => {
  const db = await baseDb();
  const cb = await mkClient(db, B, 'Bea');
  const boatB = (await as(db, 'authenticated', B, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1,$2) returning id', [cb, 'B boat']))).rows[0].id;
  const upd = await as(db, 'authenticated', A, (tx) => tx.query(`update public.clients set first_name = 'Hacked' where id = $1`, [cb]));
  assert.equal(upd.affectedRows, 0);
  const updB = await as(db, 'authenticated', A, (tx) => tx.query(`update public.client_boats set name = 'Hacked' where id = $1`, [boatB]));
  assert.equal(updB.affectedRows, 0);
  assert.equal((await as(db, 'authenticated', A, (tx) => tx.query('delete from public.client_boats where id = $1', [boatB]))).affectedRows, 0);
  assert.equal((await as(db, 'authenticated', A, (tx) => tx.query('delete from public.clients where id = $1', [cb]))).affectedRows, 0);
  const after = await rows(db, 'select c.first_name, b.name from public.clients c join public.client_boats b on b.client_id = c.id');
  assert.deepEqual(after, [{ first_name: 'Bea', name: 'B boat' }]);
  await failsWith(as(db, 'authenticated', A, (tx) => tx.query('insert into public.clients (user_id, first_name) values ($1, $2)', [B, 'Planted'])), /row-level security/);
  const own = await mkClient(db, A);
  await failsWith(as(db, 'authenticated', A, (tx) => tx.query('update public.clients set user_id = $1 where id = $2', [B, own])), /row-level security/);
});

test("A cannot add a boat to B's client, and cannot move a boat to B's client", async () => {
  const db = await baseDb();
  const cb = await mkClient(db, B, 'Bea'), ca = await mkClient(db, A, 'Ann');
  await failsWith(as(db, 'authenticated', A, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1, $2)', [cb, 'Planted'])), /row-level security/);
  await failsWith(as(db, 'authenticated', A, (tx) => tx.query('insert into public.client_boats (client_id, user_id, name) values ($1, $2, $3)', [cb, B, 'Planted'])), /row-level security/);
  const mine = (await as(db, 'authenticated', A, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1,$2) returning id', [ca, 'Mine']))).rows[0].id;
  await failsWith(as(db, 'authenticated', A, (tx) => tx.query('update public.client_boats set client_id = $1 where id = $2', [cb, mine])), /row-level security/);
  assert.equal((await rows(db, 'select count(*)::int n from public.client_boats where client_id = $1', [cb]))[0].n, 0);
});

test('deleting a client deletes its boats; deleting a user deletes their clients and boats and nobody else\'s', async () => {
  const db = await baseDb();
  const ca = await mkClient(db, A, 'Ann'), cb = await mkClient(db, B, 'Bea');
  await as(db, 'authenticated', A, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1,$2),($1,$3)', [ca, 'A1', 'A2']));
  await as(db, 'authenticated', B, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1,$2)', [cb, 'B1']));
  const ca2 = await mkClient(db, A, 'Ann2');
  await as(db, 'authenticated', A, (tx) => tx.query('insert into public.client_boats (client_id, name) values ($1,$2)', [ca2, 'A3']));
  assert.equal((await as(db, 'authenticated', A, (tx) => tx.query('delete from public.clients where id = $1', [ca]))).affectedRows, 1);
  assert.deepEqual((await rows(db, 'select name from public.client_boats order by name')).map((r) => r.name), ['A3', 'B1']);
  await db.query('delete from auth.users where id = $1', [A]);
  assert.deepEqual((await rows(db, 'select first_name from public.clients')).map((r) => r.first_name), ['Bea']);
  assert.deepEqual((await rows(db, 'select name from public.client_boats')).map((r) => r.name), ['B1']);
});

test('length limits: 200 characters per text field and 254 for email are accepted, one more is refused', async () => {
  const db = await baseDb();
  const ok = await as(db, 'authenticated', A, (tx) => tx.query(
    'insert into public.clients (company, first_name, last_name, phone, email) values ($1,$2,$3,$4,$5) returning id',
    ['c'.repeat(200), 'f'.repeat(200), 'l'.repeat(200), 'p'.repeat(200), 'e'.repeat(254)]));
  const cid = ok.rows[0].id;
  for (const f of ['company', 'first_name', 'last_name', 'phone']) {
    await failsWith(as(db, 'authenticated', A, (tx) => tx.query(`insert into public.clients (${f}) values ($1)`, ['x'.repeat(201)])), /clients_length_limits/);
  }
  await failsWith(as(db, 'authenticated', A, (tx) => tx.query('insert into public.clients (email) values ($1)', ['x'.repeat(255)])), /clients_length_limits/);
  await failsWith(as(db, 'authenticated', A, (tx) => tx.query('update public.clients set first_name = $1 where id = $2', ['x'.repeat(201), cid])), /clients_length_limits/);
  await as(db, 'authenticated', A, (tx) => tx.query(
    'insert into public.client_boats (client_id, name, make, model, number, year, hin) values ($1,$2,$3,$4,$5,$6,$7)',
    [cid, 'n'.repeat(200), 'm'.repeat(200), 'o'.repeat(200), 'u'.repeat(200), 'y'.repeat(200), 'h'.repeat(200)]));
  for (const f of ['name', 'make', 'model', 'number', 'year', 'hin']) {
    await failsWith(as(db, 'authenticated', A, (tx) => tx.query(`insert into public.client_boats (client_id, ${f}) values ($1, $2)`, [cid, 'x'.repeat(201)])), /client_boats_length_limits/);
  }
});

test('updated_at moves on an update, created_at does not', async () => {
  const db = await baseDb();
  const id = await mkClient(db, A);
  await db.query(`update public.clients set created_at = '2026-01-01', updated_at = '2026-01-01' where id = $1`, [id]);
  await as(db, 'authenticated', A, (tx) => tx.query(`update public.clients set phone = '1' where id = $1`, [id]));
  const r = (await rows(db, `select created_at < now() - interval '30 days' as old_created, updated_at > now() - interval '1 day' as new_updated from public.clients where id = $1`, [id]))[0];
  assert.deepEqual(r, { old_created: true, new_updated: true });
});

test('the schema refuses, changing nothing, when public.update_updated_at() is missing', async () => {
  const db = await baseDb({ schema: false });
  await db.exec('drop function public.update_updated_at()');
  const r = await runScript(db, SCHEMA);
  assert.equal(r.ok, false);
  assert.match(r.message, /update_updated_at/);
  assert.equal((await rows(db, `select to_regclass('public.clients') is null as gone`))[0].gone, true);
});

test('the post-flight catches a table left readable by anon', async () => {
  const db = await baseDb({ schema: false });
  const broken = SCHEMA.replace('revoke all on public.clients from public, anon, authenticated;', '');
  assert.notEqual(broken, SCHEMA);
  const r = await runScript(db, broken);
  assert.equal(r.ok, false);
  assert.match(r.message, /anon holds a privilege/);
});

test('authenticated holds exactly select, insert, update and delete on both tables, and is refused truncate, references and trigger', async () => {
  const db = await baseDb();
  for (const t of ['clients', 'client_boats']) {
    for (const [priv, want] of [['select', true], ['insert', true], ['update', true], ['delete', true], ['truncate', false], ['references', false], ['trigger', false]]) {
      const r = (await rows(db, `select has_table_privilege('authenticated', 'public.${t}', '${priv}') h, has_table_privilege('anon', 'public.${t}', '${priv}') a`))[0];
      assert.equal(r.h, want, `authenticated ${priv} on ${t}`);
      assert.equal(r.a, false, `anon ${priv} on ${t}`);
    }
    await failsWith(as(db, 'authenticated', A, (tx) => tx.query(`truncate public.${t}`)), /permission denied/);
  }
});

test('the post-flight catches authenticated keeping truncate, references or trigger', async () => {
  const db = await baseDb({ schema: false });
  const broken = SCHEMA.replace('revoke all on public.clients from public, anon, authenticated;', 'revoke all on public.clients from public, anon;');
  assert.notEqual(broken, SCHEMA);
  const r = await runScript(db, broken);
  assert.equal(r.ok, false);
  assert.match(r.message, /authenticated holds more than the four row privileges on public\.clients/);
});

test('the post-flight catches anon keeping only truncate, references or trigger', async () => {
  const db = await baseDb({ schema: false });
  const broken = SCHEMA.replace('revoke all on public.clients from public, anon, authenticated;', 'revoke select, insert, update, delete on public.clients from public, anon, authenticated;');
  assert.notEqual(broken, SCHEMA);
  const r = await runScript(db, broken);
  assert.equal(r.ok, false);
  assert.match(r.message, /anon holds a privilege on public\.clients/);
});

test('rollback drops both tables, twice, and touches nothing else', async () => {
  const db = await baseDb();
  await db.query(`insert into public.estimates (user_id, customer_first) values ($1, 'Keep')`, [A]);
  await mkClient(db, A);
  for (let i = 0; i < 2; i++) { const r = await runScript(db, ROLLBACK); assert.ok(r.ok, r.message); }
  assert.equal((await rows(db, `select to_regclass('public.clients') is null a, to_regclass('public.client_boats') is null b`))[0].a, true);
  assert.deepEqual((await rows(db, 'select customer_first from public.estimates')).map((r) => r.customer_first), ['Keep']);
  assert.equal((await runScript(db, SCHEMA)).ok, true, 'the schema applies again after a rollback');
});
