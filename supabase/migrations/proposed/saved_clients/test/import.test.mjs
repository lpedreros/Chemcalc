// PROPOSED -- NOT APPLIED. The one shared matching fixture, run through the import SQL (PGlite) and through the estimator's JavaScript
// (testing/clients.js), plus the import's own behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseDb, runScript, rows, loadEstimates, loadClientsJs, planImportJs, snapshotClients, normalizeExpected,
  IMPORT, MATCH_FUNCTIONS, FIXTURE, USERS } from './helpers.mjs';

const js = loadClientsJs();
const CF = ['company', 'first_name', 'last_name', 'phone', 'email'];
const BF = ['name', 'make', 'model', 'number', 'year', 'hin'];
const pick = (o, f) => Object.fromEntries(f.map((k) => [k, o[k] ?? '']));
const sqlRow = (o, f) => f.map((k) => o[k] ?? '');
const noticeCounts = (r) => { const m = /(\d+) clients added, (\d+) boats added/.exec(r.notices.join('\n')); return m ? [Number(m[1]), Number(m[2])] : null; };

async function matchDb() {
  const db = await baseDb({ schema: false });
  const r = await runScript(db, MATCH_FUNCTIONS);
  assert.ok(r.ok, r.message);
  return db;
}

test('client pairs: the SQL function, the JavaScript function and the fixture agree on every pair', async () => {
  const db = await matchDb();
  assert.ok(FIXTURE.clientPairs.length >= 19);
  for (const p of FIXTURE.clientPairs) {
    const sql = (await rows(db, 'select pg_temp.sc_client_match($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) m', [...sqlRow(p.a, CF), ...sqlRow(p.b, CF)]))[0].m;
    const swapped = (await rows(db, 'select pg_temp.sc_client_match($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) m', [...sqlRow(p.b, CF), ...sqlRow(p.a, CF)]))[0].m;
    assert.equal(sql, p.match, 'SQL: ' + p.label);
    assert.equal(js.scClientMatch(pick(p.a, CF), pick(p.b, CF)), p.match, 'JS: ' + p.label);
    assert.equal(js.scClientMatch(pick(p.b, CF), pick(p.a, CF)), p.match, 'JS swapped: ' + p.label);
    assert.equal(swapped, p.match, 'SQL swapped: ' + p.label);
  }
});

test('boat pairs: the SQL function, the JavaScript function and the fixture agree on every pair', async () => {
  const db = await matchDb();
  const f = ['name', 'make', 'model', 'number', 'year', 'hin'];
  for (const p of FIXTURE.boatPairs) {
    const sql = (await rows(db, 'select pg_temp.sc_boat_match($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) m', [...sqlRow(p.a, f), ...sqlRow(p.b, f)]))[0].m;
    assert.equal(sql, p.match, 'SQL: ' + p.label);
    assert.equal(js.scBoatMatch(pick(p.a, BF), pick(p.b, BF)), p.match, 'JS: ' + p.label);
    assert.equal(js.scBoatMatch(pick(p.b, BF), pick(p.a, BF)), p.match, 'JS swapped: ' + p.label);
  }
});

test('the import fixture: the SQL import, the JavaScript plan and the hand-written expectation give the same clients and boats', async () => {
  const db = await baseDb();
  await loadEstimates(db, FIXTURE.estimates);
  const r = await runScript(db, IMPORT);
  assert.ok(r.ok, r.message);
  const expected = normalizeExpected(FIXTURE.expected);
  const fromSql = await snapshotClients(db);
  assert.deepEqual(fromSql, expected, 'SQL import');
  const plan = planImportJs(js, FIXTURE.estimates);
  assert.deepEqual(plan.out, expected, 'JavaScript plan');
  assert.deepEqual(noticeCounts(r), [14, 17]);
  const total = (o) => [Object.values(o).flat().length, Object.values(o).flat().reduce((n, c) => n + c.boats.length, 0)];
  assert.deepEqual(total(expected), [14, 17]);
  assert.deepEqual(FIXTURE.estimates.map((e) => e.user_id).filter((u, i, a) => a.indexOf(u) === i).sort(), [USERS.a, USERS.b].sort());
});

test('running the import a second time adds nothing and changes nothing', async () => {
  const db = await baseDb();
  await loadEstimates(db, FIXTURE.estimates);
  assert.ok((await runScript(db, IMPORT)).ok);
  const before = await rows(db, 'select * from public.clients order by id');
  const boatsBefore = await rows(db, 'select * from public.client_boats order by id');
  const again = await runScript(db, IMPORT);
  assert.ok(again.ok, again.message);
  assert.deepEqual(noticeCounts(again), [0, 0]);
  assert.deepEqual(await rows(db, 'select * from public.clients order by id'), before);
  assert.deepEqual(await rows(db, 'select * from public.client_boats order by id'), boatsBefore);
});

test('a client the estimator already saved is matched and left as it is; its new boats are added; no duplicate client', async () => {
  const db = await baseDb();
  await loadEstimates(db, FIXTURE.estimates);
  const pat = (await db.query(`insert into public.clients (user_id, first_name, last_name, phone, email, created_at) values ($1,'Patrick','Doe','999','PAT1@x.com','2026-01-01') returning id`, [USERS.a])).rows[0].id;
  await db.query(`insert into public.client_boats (client_id, user_id, name, make, model) values ($1,$2,'Pat Boat','Grady','White')`, [pat, USERS.a]);
  const r = await runScript(db, IMPORT);
  assert.ok(r.ok, r.message);
  const clients = await rows(db, `select * from public.clients where user_id = $1 and lower(email) = 'pat1@x.com'`, [USERS.a]);
  assert.equal(clients.length, 1);
  assert.equal(clients[0].first_name, 'Patrick', 'the existing details are not overwritten');
  assert.equal(clients[0].phone, '999');
  assert.deepEqual(noticeCounts(r), [13, 16], 'Pat\'s client and Grady White boat matched the saved ones: one client and one boat fewer');
  const plan = planImportJs(js, FIXTURE.estimates, {
    clients: (await rows(db, 'select * from public.clients where id = $1', [pat])),
    boats: (await rows(db, 'select * from public.client_boats where client_id = $1', [pat]))
  });
  assert.equal(Object.values(plan.out).flat().length, 13);
});

test('the import skips estimates with no client detail, and a client with no boat detail gets no boat', async () => {
  const db = await baseDb();
  await loadEstimates(db, [
    { id: '00000000-0000-4000-8000-000000000001', user_id: USERS.a, updated_at: '2026-01-01T00:00:00Z', customer_first: '', customer_last: ' ', customer_phone: null, customer_email: '', boat_name: 'Lonely', boat_make: 'X', boat_model: 'Y', hin: 'H', estimate_data: {} },
    { id: '00000000-0000-4000-8000-000000000002', user_id: USERS.a, updated_at: '2026-01-02T00:00:00Z', customer_first: 'Solo', customer_last: '', customer_phone: '', customer_email: '', boat_name: '', boat_make: ' ', boat_model: '', hin: '', estimate_data: { boatNumber: ' ', boatYear: '' } },
  ]);
  const r = await runScript(db, IMPORT);
  assert.ok(r.ok, r.message);
  assert.deepEqual(noticeCounts(r), [1, 0]);
  assert.deepEqual((await rows(db, 'select first_name, last_name, phone, email, company from public.clients')), [{ first_name: 'Solo', last_name: null, phone: null, email: null, company: null }]);
});

test('the import refuses, changing nothing, when the schema is not applied', async () => {
  const db = await baseDb({ schema: false });
  const r = await runScript(db, IMPORT);
  assert.equal(r.ok, false);
  assert.match(r.message, /apply 20261218000000_saved_clients_schema\.sql first/);
});

test('the import leaves public.estimates exactly as it was', async () => {
  const db = await baseDb();
  await loadEstimates(db, FIXTURE.estimates);
  const before = await rows(db, 'select * from public.estimates order by id');
  assert.ok((await runScript(db, IMPORT)).ok);
  assert.deepEqual(await rows(db, 'select * from public.estimates order by id'), before);
});
