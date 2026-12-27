// node --test tools/verify/lettering_order.test.mjs
// The lettering-order Edge Function against the real migration in a local Postgres (PGlite, installed in
// supabase/migrations/proposed/trello_vault by `npm ci`), with stand-ins for Resend, Trello and the sign-in service, and
// the real lettering-file function behind them. Nothing leaves this computer. Each test names the statement it holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as R from '../../supabase/functions/lettering-order/rules.ts';
import * as H from '../../supabase/functions/lettering-order/handler.ts';
import * as FileH from '../../supabase/functions/lettering-file/handler.ts';
import { drawPiece } from '../../supabase/functions/lettering-file/draw.mjs';

const at = (p) => fileURLToPath(new URL('../../' + p, import.meta.url));
const require = createRequire(new URL('../../supabase/migrations/proposed/trello_vault/package.json', import.meta.url));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const MIGRATION = readFileSync(at('supabase/migrations/proposed/lettering_orders/20261228090000_lettering_orders.sql'), 'utf8');

const db = new PGlite();
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create schema auth; create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;`);
await db.exec(MIGRATION);
await db.exec(readFileSync(at('supabase/migrations/proposed/lettering_payments/20261228120000_lettering_payments.sql'), 'utf8'));

const SERVICE = 'service-key-SECRET', TKEY = 'trellokey123', TTOKEN = 'trellotoken-SECRET';
const ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: SERVICE, RESEND_API_KEY: 're_SECRET' };
const LISTS = [['estimate', 'Need To Estimate'], ['approved', 'Estimate Approved'], ['progress', 'In Progress'], ['done', 'Work Completed'], ['billed', 'Billed'], ['paid', 'Paid by Client'], ['cancelled', 'Cancelled'], ['archived', 'Archived']]
  .map(([k, name], i) => ({ id: 'list0000' + k, name, pos: (i + 1) * 100 }));
const L = Object.fromEntries(LISTS.map((l) => [l.id.slice(8), l.id]));
const OWNER_ID = '00000000-0000-4000-8000-00000000000a';
const LOGS = [];
for (const level of ['error', 'warn', 'log']) { const was = console[level]; console[level] = (...a) => { LOGS.push(a.map(String).join(' ')); if (process.env.SHOW_LOGS) was(...a); }; }
const say = process.stdout.write.bind(process.stdout);

/* ---------- the stand-ins ---------- */

// PostgREST over the real tables and functions.
async function restCall(path, init) {
  const [table, query = ''] = path.split('?');
  if (table.startsWith('rpc/')) {
    const fn = table.slice(4), args = JSON.parse(init.body), names = Object.keys(args);
    const values = names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]));
    const res = await db.query(`select to_json(public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})) r`, values);
    return res.rows[0].r;
  }
  const params = new URLSearchParams(query), values = [], where = [];
  const cond = (col, v) => {
    if (v === 'is.null') return `${col} is null`;
    if (v === 'not.is.null') return `${col} is not null`;
    const [op, ...rest] = v.split('.'); values.push(rest.join('.'));
    return `${col} ${{ eq: '=', lt: '<', gt: '>' }[op]} $${values.length}`;
  };
  for (const [k, v] of params) {
    if (['select', 'order', 'limit'].includes(k)) continue;
    if (k === 'or') where.push('(' + v.slice(1, -1).split(',').map((x) => { const [col, ...rest] = x.split('.'); return cond(col, rest.join('.')); }).join(' or ') + ')');
    else where.push(cond(k, v));
  }
  if (init.method === 'PATCH') {
    const change = JSON.parse(init.body), cols = Object.keys(change);
    values.push(JSON.stringify(change));
    await db.query(`update public.${table} o set ${cols.map((c) => `${c} = r.${c}`).join(', ')} from jsonb_populate_record(null::public.${table}, $${values.length}::jsonb) r where ${where.map((w) => 'o.' + w).join(' and ')}`, values);
    return null;
  }
  const order = params.get('order') ? ' order by ' + params.get('order').replace('.', ' ') : '';
  const limit = params.get('limit') ? ' limit ' + Number(params.get('limit')) : '';
  const sql = `select coalesce(json_agg(t), '[]') r from (select ${params.get('select') || '*'} from public.${table}${where.length ? ' where ' + where.join(' and ') : ''}${order}${limit}) t`;
  return (await db.query(sql, values)).rows[0].r;
}

async function world({ settings = true, ...faults } = {}) {
  await db.exec('delete from public.lettering_orders; delete from public.lettering_colors; delete from public.lettering_stock_changes; delete from public.lettering_settings;');
  await db.exec(`alter sequence public.lettering_number restart`);
  if (settings) {
    await db.query(`insert into public.lettering_settings (trello_user, board_id, list_order, list_request, accepted_lists, list_cancelled, label_id) values ($1, 'board00000001', $2, $3, $4, $5, 'label0000vinyl')`,
      [OWNER_ID, L.approved, L.estimate, [L.approved, L.progress, L.done, L.billed, L.paid], L.cancelled]);
  }
  const w = {
    faults, events: [], mails: [], keys: new Map(), cards: new Map(), posts: 0, nextCard: 1, work: [], now: null,
  };
  const trello = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace('/1', ''), method = init.method, q = Object.fromEntries(u.searchParams);
    assert.equal(q.key, TKEY); assert.equal(q.token, TTOKEN);
    w.events.push(`trello ${method} ${path}`);
    // Trello refuses a long address before it reads it
    if (url.length > 8000) return new Response('URI Too Long', { status: 414 });
    const sent = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
    if (w.faults.trello === 'silent') throw new TypeError('fetch failed: ' + url);
    if (w.faults.trello) return new Response('unauthorized token', { status: w.faults.trello });
    let m;
    if (/^\/boards\/[^/]+\/lists$/.test(path)) return Response.json([...LISTS].reverse());
    if ((m = /^\/boards\/[^/]+\/cards\/(open|all)$/.exec(path))) return Response.json([...w.cards.values()].filter((c) => !c.deleted && (m[1] === 'all' || !c.closed)));
    if (path === '/cards' && method === 'POST') {
      w.posts++;
      const card = { id: 'card0000000' + w.nextCard++, name: sent.name, desc: sent.desc, idList: sent.idList, idLabels: sent.idLabels, pos: sent.pos, length: String(init.body).length, closed: false, files: [], comments: [], shortUrl: 'https://trello.com/c/abc' + w.nextCard };
      w.cards.set(card.id, card);
      return Response.json(card);
    }
    const card = w.cards.get((m = /^\/cards\/([^/]+)/.exec(path))[1]);
    if (!card || card.deleted) return new Response('not found', { status: 404 });
    if (path.endsWith('/attachments') && method === 'GET') return Response.json(card.files.map((f) => ({ name: f.name })));
    if (path.endsWith('/attachments')) {
      if (w.faults.attach) return new Response('too big', { status: 413 });
      card.files.push({ name: init.body.get('name'), bytes: new Uint8Array(await init.body.get('file').arrayBuffer()) });
      return Response.json({ id: 'att' });
    }
    if (path.endsWith('/actions')) return Response.json(card.comments.map((text) => ({ data: { text } })));
    if (path.endsWith('/actions/comments')) { card.comments.push(sent.text); return Response.json({ id: 'action' }); }
    if (method === 'PUT') { card.idList = q.idList; return Response.json(card); }
    throw new Error('unexpected Trello call ' + method + ' ' + path);
  };
  const resend = async (init) => {
    const key = init.headers['Idempotency-Key'], message = JSON.parse(init.body);
    const who = message.to[0] === H.SHOP_TO ? 'shop' : 'thanks';
    w.events.push('mail ' + who);
    const fault = w.faults[who + 'Mail'];
    if (fault === 'silent') throw new TypeError('fetch failed');
    if (fault) return Response.json({ name: 'validation_error', message: 'no ' + message.to[0] }, { status: fault });
    if (w.keys.has(key)) return w.keys.get(key) === init.body ? Response.json({ id: 'same' }) : Response.json({ name: 'invalid_idempotent_request' }, { status: 409 });
    w.keys.set(key, init.body); w.mails.push({ who, key, ...message });
    return Response.json({ id: 'mail' });
  };
  const fileDeps = {
    env: { SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, fonts: new Map(), readDesign: R.readDesign, draw: drawPiece,
    fetch: async (url) => new Response(readFileSync(at('testing/vendor/lettering-fonts/' + url.split('/').pop()))),
  };
  const fetch = async (url, init = {}) => {
    if (url.startsWith('https://db.test/rest/v1/')) {
      assert.equal(init.headers.apikey, SERVICE);
      const path = url.slice('https://db.test/rest/v1/'.length);
      if (w.faults.db && w.faults.db(path, init)) return new Response('{"message":"broken"}', { status: 500 });
      if (path === 'rpc/trello_read_credentials') { assert.deepEqual(JSON.parse(init.body), { p_user_id: OWNER_ID }); return Response.json([{ api_key: TKEY, token: TTOKEN }]); }
      const out = await restCall(path, init);
      return out === null ? new Response(null, { status: 204 }) : Response.json(out);
    }
    if (url === 'https://db.test/auth/v1/user') {
      const users = { 'Bearer owner-token': { app_metadata: { role: 'owner' } }, 'Bearer other-token': { app_metadata: {}, user_metadata: { role: 'owner' } } };
      return users[init.headers.Authorization] ? Response.json(users[init.headers.Authorization]) : new Response('{}', { status: 401 });
    }
    if (url === 'https://db.test/functions/v1/lettering-file') {
      w.events.push('file');
      const design = JSON.parse(init.body).design;
      const fault = w.faults.file?.(design);
      if (fault === 'late') { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; }
      if (fault) return Response.json({ error: fault }, { status: 500 });
      // the sample pieces state sizes their designs do not have, so no file says its size here
      const made = await FileH.handle(new Request(url, init), fileDeps);
      made.headers.delete('X-Piece-Size');
      return made;
    }
    if (url === 'https://api.resend.com/emails') return resend(init);
    if (url.startsWith('https://api.trello.com/1/')) return trello(url, init);
    throw new Error('unexpected address ' + url);
  };
  w.deps = { env: ENV, fetch, rules: R, background: (p) => w.work.push(p) };
  w.settle = async () => { while (w.work.length) await w.work.shift(); };
  w.call = async (body, { token, origin = 'https://chemcalc.co', ip = '203.0.113.7', method = 'POST', raw } = {}) => {
    const headers = { Origin: origin, ...(ip ? { 'x-forwarded-for': ip + ', 10.0.0.1' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) };
    const res = await H.handle(new Request('https://db.test/functions/v1/lettering-order', { method, headers, body: method === 'POST' ? raw ?? JSON.stringify(body) : undefined }), w.deps);
    return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() };
  };
  w.order = async (body, options) => { const res = await w.call(body, options); await w.settle(); return res; };
  w.owner = async (body) => { const res = await w.call(body, { token: 'owner-token' }); await w.settle(); return res; };
  w.row = async (number = 1001) => (await restCall(`lettering_orders?select=*&number=eq.${number}`, {}))[0];
  w.count = async () => (await db.query('select count(*)::int n from public.lettering_orders')).rows[0].n;
  w.feet = async () => Object.fromEntries((await db.query('select color, film, feet_left::float f from public.lettering_colors order by film, color')).rows.map((r) => [`${r.color} ${r.film}`, r.f]));
  w.stock = async (args) => { await db.exec('set role service_role'); try { await db.query(`select public.lettering_stock(${args})`); } finally { await db.exec('reset role'); } };
  w.card = () => [...w.cards.values()].at(-1);
  w.mail = (who) => w.mails.filter((m) => m.who === who);
  return w;
}

/* ---------- what the page posts ---------- */

const design = (over = {}) => ({
  v: 1, t: 'name', d: 0, f: 'anton', sp: 0, al: 'center', m: 'cast', c: '#1B2A4A', c2: '#0072CE', fm: 'solid', o: [], sh: [0, 'hard', 'br', 'mid', 'medium', '#141414'],
  hu: '#F3F4F1', cap: 4, sx: 1, lk: 1, q: 1, fu: 'ship', in: 0, x: 'Second Wind', ...over,
});
const NAME = { design: design(), price: '$80', ship: '$15', size: '24.16 x 4.43 in', capitals: '4.1 in' };
const REG = { design: design({ t: 'reg', x: 'FL 1234 AB', o: [['medium', '#FFFFFF']] }), price: '$75', ship: '$15', size: '13.9 x 3.04 in', capitals: '3 in' };
let serial = 0;
const body = (over = {}) => ({ action: 'order', id: `10000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`, name: 'Maria Lopez', email: 'maria@example.com', phone: '(321) 555-0100', zip: '', message: '', fulfill: 'ship', skipMeasure: false, pieces: [NAME, REG], ...over });
const installed = (over = {}) => {
  const piece = (p, price) => ({ ...p, design: { ...p.design, fu: 'install' }, price, ship: '' });
  return body({ fulfill: 'install', zip: '32127', pieces: [piece(NAME, '$235'), piece(REG, '$100 to $150')], ...over });
};
const request = (over = {}) => body({ pieces: [{ ...NAME, price: 'Custom quote' }], ...over });

/* ---------- who may order and what is accepted ---------- */

test('C1 an order needs no account, and only the three ChemCalc origins are answered', async () => {
  const w = await world();
  for (const origin of ['https://chemcalc.co', 'https://www.chemcalc.co', 'https://testing.chemcalc.co']) {
    assert.equal((await w.call(null, { method: 'OPTIONS', origin })).headers.get('Access-Control-Allow-Origin'), origin);
  }
  assert.equal((await w.call(null, { method: 'OPTIONS', origin: 'https://evil.example' })).headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await w.order(body())).status, 200);
});

test('C1 every field is checked: anything else is 400 and nothing is saved', async () => {
  const w = await world();
  const one = (p) => ({ pieces: [{ ...NAME, ...p }] });
  const bad = [
    { id: 'abc' }, { name: '' }, { name: 'x'.repeat(101) }, { name: 'A\nB' }, { email: 'no' }, { email: 'a@b.co, c@d.co' }, { email: 'a@b.co\r\nBcc: x@y.co' }, { email: 'x'.repeat(250) + '@b.co' },
    { phone: 'x'.repeat(41) }, { phone: '1\n2' }, { zip: '3212' }, { zip: 'ABCDE' }, { message: 'x'.repeat(2001) }, { message: 'a\u0000b' }, { message: 5 }, { fulfill: 'pickup' },
    { pieces: [] }, { pieces: Array(7).fill(NAME) }, { pieces: [null] }, one({ design: design({ x: '' }) }), one({ design: design({ f: 'comic' }) }), one({ design: design({ x: 'Ωμέγα' }) }),
    one({ design: design({ c: '#123456' }) }), one({ design: design({ q: 21 }) }), one({ design: design({ x: 'x'.repeat(29) }) }), one({ design: design({ fu: 'install' }) }),
    one({ price: '80' }), one({ price: '$80 + tax' }), one({ price: '$80<b>' }), one({ size: '24 by 4' }), one({ capitals: '4' }), one({ ship: '$1' }), one({ ship: '' }),
    { skipMeasure: true }, { skipMeasure: 'yes' },
  ];
  for (const over of bad) assert.equal((await w.order(body(over))).status, 400, JSON.stringify(over).slice(0, 120));
  for (const over of [{ phone: '' }, { zip: '' }]) assert.equal((await w.order(installed(over))).status, 400, 'install needs ' + Object.keys(over));
  assert.equal((await w.call(null, { raw: 'not json' })).status, 400);
  assert.equal((await w.call(null, { raw: JSON.stringify(body({ message: 'm' })) + ' '.repeat(33 * 1024) })).status, 400, 'over 32 KB');
  assert.equal(await w.count(), 0); assert.equal(w.mails.length, 0);
});

test('C1 a skipped measuring visit needs the confirmed sizes, saved with the order and the time', async () => {
  const w = await world();
  assert.equal((await w.order(installed({ skipMeasure: true }))).status, 400, 'no confirmation');
  assert.equal((await w.order(installed({ skipMeasure: true, confirmed: ['24.16 x 4.43 in', '14 x 3 in'] }))).status, 400, 'other sizes');
  assert.equal((await w.order(installed({ skipMeasure: true, confirmed: ['24.16 x 4.43 in', '13.9 x 3.04 in'] }))).status, 200);
  const row = await w.row();
  assert.deepEqual(row.confirmed_sizes, ['24.16 x 4.43 in', '13.9 x 3.04 in']);
  assert.ok(Date.now() - Date.parse(row.confirmed_at) < 60000);
});

/* ---------- saving ---------- */

test('C2 the order is saved first and answered with its number; the same id gives the same number and no second email', async () => {
  const w = await world();
  const order = body();
  const res = await w.call(order);
  assert.deepEqual(res.body, { number: 1001, kind: 'order' });
  assert.equal(await w.count(), 1, 'saved when the answer comes');
  await w.settle();
  const again = await w.order(order);
  assert.deepEqual(again.body, { number: 1001, kind: 'order' });
  assert.equal(await w.count(), 1);
  assert.deepEqual(w.mails.map((m) => m.who), ['thanks', 'shop']); assert.equal(w.posts, 1);
});

test('D each piece is saved with its words and file name, which the owner page shows', async () => {
  const w = await world();
  await w.order(body());
  const { words } = (await w.row()).pieces[0];
  assert.equal(words.text, 'Second Wind');
  assert.equal(words.file, 'Second Wind cut.pdf');
  for (const key of ['type', 'colors', 'material', 'font']) assert.ok(words[key], key);
});

test('C2 the limits of any 24 hours: 10 orders, 3 for one email address, 4 for one network address: 429 and nothing saved', async () => {
  let w = await world();
  for (let i = 0; i < 3; i++) assert.equal((await w.order(body())).status, 200);
  assert.equal((await w.order(body())).status, 429); assert.equal(await w.count(), 3);
  w = await world();
  for (let i = 0; i < 4; i++) assert.equal((await w.order(body({ email: `p${i}@example.com` }))).status, 200);
  assert.equal((await w.order(body({ email: 'p9@example.com' }))).status, 429); assert.equal(await w.count(), 4);
  assert.equal(w.mail('thanks').length, 4, 'the limits hold the thank-you back too');
});

test('C2 and G twenty orders at once stay within the limits', async () => {
  const w = await world();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => w.call(body({ email: `p${i}@example.com` }), { ip: `198.51.100.${i}` })));
  await w.settle();
  assert.equal(results.filter((r) => r.status === 200).length, 10); assert.equal(results.filter((r) => r.status === 429).length, 10);
  assert.deepEqual(results.filter((r) => r.status === 200).map((r) => r.body.number).sort(), Array.from({ length: 10 }, (_, i) => 1001 + i));
  assert.equal(await w.count(), 10); assert.equal(w.mail('thanks').length, 10); assert.equal(w.mail('shop').length, 10); assert.equal(w.posts, 10);
});

test('C2 the network address is kept only as a hash', async () => {
  const w = await world();
  await w.order(body(), { ip: '203.0.113.99' });
  const row = await w.row();
  assert.match(row.ip_hash, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(row).includes('203.0.113.99'));
});

test('C2 network address codes older than 30 days are cleared when the page asks for stock', async () => {
  const w = await world();
  await w.order(body());
  await w.call({ action: 'stock' });
  await w.settle();
  assert.ok((await w.row()).ip_hash, 'a new one stays');
  await db.query("update public.lettering_orders set created_at = now() - interval '31 days'");
  await w.call({ action: 'stock' });
  await w.settle();
  assert.equal((await w.row()).ip_hash, null);
});

test('C2 a table that cannot be written or read gives 503, and nothing is sent', async () => {
  const w = await world({ db: (path) => path.startsWith('rpc/lettering_save_order') });
  assert.equal((await w.order(body())).status, 503);
  w.faults.db = (path) => path.startsWith('lettering_colors');
  assert.equal((await w.call({ action: 'stock' })).status, 503);
  assert.equal(w.mails.length, 0); assert.equal(w.posts, 0);
});

test('C2 placed order or price request: every piece priced and the shipping or travel too', async () => {
  const kind = async (b) => { const w = await world(); const res = await w.order(b); assert.equal(res.status, 200, JSON.stringify(res.body)); return [res.body.kind, (await w.row()).totals.total]; };
  assert.deepEqual(await kind(body()), ['order', '$150 before tax']);
  assert.deepEqual(await kind(installed()), ['order', '$415 to $465 before tax']);
  assert.deepEqual(await kind(body({ pieces: [NAME, { ...REG, price: 'Custom quote' }] })), ['request', '$95 + custom quote']);
  assert.deepEqual(await kind(body({ pieces: [NAME, { ...REG, ship: 'Quote' }] })), ['request', '$135 + shipping quote']);
  assert.deepEqual(await kind(installed({ zip: '32801' })), ['request', '$315 to $365 + travel quote']);
  assert.deepEqual(await kind(installed({ zip: '32922' })), ['order', '$465 to $515 before tax']);
});

/* ---------- what happens after ---------- */

test('C3 the thank-you goes first, then the files, then the vinyl and the card, then the shop email with the card link', async () => {
  const w = await world();
  const res = await w.call(body());
  await w.settle();
  assert.equal(res.status, 200);
  const first = (e) => w.events.findIndex((x) => x.startsWith(e)), last = (e) => w.events.findLastIndex((x) => x.startsWith(e));
  assert.equal(w.events[0], 'mail thanks');
  assert.ok(first('mail thanks') < first('file') && last('file') < first('trello POST /cards') && last('trello POST') < first('mail shop'), w.events.join('\n'));
  assert.equal(w.events.filter((e) => e === 'file').length, 2, 'one call per piece');
  assert.ok(w.mail('shop')[0].text.includes(w.card().shortUrl));
});

test('C3 and G a piece whose file fails or is late is named on the card and in the shop email; all else goes on, once', async () => {
  for (const [fault, reason] of [['The file could not be made.', 'The file could not be made.'], ['late', 'no file within 60 seconds']]) {
    const w = await world({ file: (d) => (d.t === 'reg' ? fault : null) });
    await w.order(body());
    assert.equal(w.posts, 1); assert.equal(w.mail('shop').length, 1);
    assert.deepEqual(w.card().files.map((f) => f.name), ['L-1001 1 Second Wind cut.pdf']);
    assert.ok(w.card().comments.some((c) => c === `Piece 2 file not made: ${reason}.`), w.card().comments.join('\n'));
    assert.ok(w.mail('shop')[0].text.includes(`Piece 2 file not made: ${reason}`));
    assert.equal(w.mail('shop')[0].attachments, undefined, 'the card was made, so nothing is attached');
    assert.deepEqual(await w.feet(), { 'Navy 220': -3.6, 'White 225': -1.5 });
    assert.ok((await w.row()).done_at, 'nothing is left to do by itself');
    await w.order(body({ email: 'x@example.com' }));
    assert.equal(w.mail('shop').length, 2, 'only the second order sends another');
  }
  assert.equal(H.FILE_WAIT_MS, 60000);
});

test('C3 a thank-you that fails changes nothing else and is named in the shop email', async () => {
  const w = await world({ thanksMail: 422 });
  await w.order(body());
  assert.equal(w.posts, 1); assert.equal(w.mail('shop').length, 1);
  assert.ok(w.mail('shop')[0].text.includes('Thank-you email to the customer not sent: Resend answered 422'));
  const row = await w.row();
  assert.equal(row.thanks.state, 'failed'); assert.ok(row.done_at); assert.ok(row.vinyl_taken_at);
  assert.ok(w.card().comments[0].includes('The thank-you email has not gone out.'));
});

test('C3 a step that was cut off is picked up by the next call, with no second card, email or subtraction', async () => {
  // each place the work can stop: the database fails from that write on
  const places = [
    (p, i) => p.startsWith('lettering_orders?id') && i.method === 'PATCH' && i.body.includes('"thanks":{"state":"sent"'),
    (p) => p === 'rpc/lettering_take_vinyl',
    (p, i) => i.method === 'PATCH' && i.body.includes('"card_id":"card'),
    (p, i) => i.method === 'PATCH' && i.body.includes('"card_done":true'),
    (p, i) => i.method === 'PATCH' && i.body.includes('"shop":{"state":"sent"'),
    (p, i) => i.method === 'PATCH' && i.body.includes('"done_at"'),
  ];
  for (const [n, stopAt] of places.entries()) {
    const w = await world();
    let down = false;
    w.faults.db = (path, init) => (down ||= !!stopAt(path, init));
    await w.order(body());
    assert.equal(down, true, 'place ' + n);
    w.faults.db = null;
    assert.equal((await w.row()).done_at, null, 'marked unfinished, place ' + n);
    await db.exec(`update public.lettering_orders set work_until = now() - interval '1 second'`);   // the hold lapses
    await w.owner({ action: 'sync' });
    assert.ok((await w.row()).done_at, 'finished, place ' + n);
    assert.equal(w.posts, 1, 'one card, place ' + n);
    assert.deepEqual(w.mails.map((m) => m.who), ['thanks', 'shop'], 'one email each, place ' + n);
    assert.equal((await db.query(`select count(*)::int n from public.lettering_stock_changes`)).rows[0].n, 2, 'taken off once, place ' + n);
    assert.deepEqual(await w.feet(), { 'Navy 220': -3.6, 'White 225': -1.5 });
    assert.equal(w.card().files.length, 2, 'two files, place ' + n);
    assert.equal(new Set(w.card().comments).size, w.card().comments.length, 'no comment twice, place ' + n);
    assert.equal(w.card().comments.length, 2, 'received and vinyl, place ' + n);
  }
});

test('C3 an email with no answer is sent again with the same key, and left to the owner once the key is forgotten', async () => {
  const w = await world({ thanksMail: 'silent' });
  await w.order(body());
  assert.equal((await w.row()).thanks.state, 'sending'); assert.equal((await w.row()).done_at, null);
  assert.ok(w.mail('shop')[0].text.includes('no answer from Resend'));
  w.faults.thanksMail = null;
  await w.owner({ action: 'sync' });
  assert.equal(w.mail('thanks').length, 1); assert.equal(w.mail('shop').length, 1);
  assert.ok((await w.row()).done_at);
  const late = await world({ thanksMail: 503 });
  await late.order(body());
  late.faults.thanksMail = null;
  late.deps.now = () => Date.now() + 24 * 3600000;
  await late.owner({ action: 'sync' });
  assert.equal((await late.row()).thanks.state, 'unknown'); assert.equal(late.mail('thanks').length, 0);
  assert.deepEqual((await late.owner({ action: 'resend', order: (await late.row()).id, what: 'thanks' })).body, { ok: true, error: null });
  assert.equal(late.mail('thanks').length, 1);
});

/* ---------- the shop's email ---------- */

test('C4 to Leo only, from ChemCalc Orders, reply to the customer; the subject, the lines, the vinyl and the card link', async () => {
  const w = await world();
  await w.stock(`220, 'Navy', 'roll', 10`);
  await w.order(body({ message: 'Please <b>hurry</b>' }));
  const [mail] = w.mail('shop');
  assert.deepEqual(mail.to, ['leo@thinkandengage.com']);
  assert.equal(mail.from, 'ChemCalc Orders <chemcalc-results@thinkandengage.com>');
  assert.equal(mail.reply_to, 'maria@example.com');
  assert.equal(mail.subject, 'Lettering order L-1001: Second Wind + FL 1234 AB, ship');
  for (const line of ['Maria Lopez', '(321) 555-0100', '1. Boat name: Second Wind, 24.16 x 4.43 in, $80', '2. Registration number: FL 1234 AB, 13.9 x 3.04 in, both sides, $75', 'Total: $150 before tax', 'Navy (220): 3.6 ft used, 6.4 ft left', 'White (225): 1.5 ft used, 1.5 ft short. Order it before cutting', w.card().shortUrl]) {
    assert.ok(mail.text.includes(line), line + '\n' + mail.text);
  }
  assert.equal(mail.attachments, undefined);
  const r = await world();
  await r.order(request({ name: 'A <script>"x"</script> B', fulfill: 'ship' }));
  const sent = r.mail('shop')[0];
  assert.equal(sent.subject, 'Lettering price request L-1001: Second Wind, ship');
  assert.ok(!sent.html.includes('<script>') && sent.html.includes('&lt;script&gt;'), 'every field escaped');
});

test('C4 with measuring skipped the email says the customer confirmed the sizes', async () => {
  const w = await world();
  await w.order(installed({ skipMeasure: true, confirmed: ['24.16 x 4.43 in', '13.9 x 3.04 in'] }));
  assert.ok(w.mail('shop')[0].text.includes('Measuring skipped. Customer confirmed the sizes'));
  assert.ok(w.mail('shop')[0].subject.endsWith(', install'));
});

test('C4 and G a failing Trello gives an email with the files and the specs, and later exactly one card', async () => {
  for (const fault of [500, 401, 'silent']) {
    const w = await world({ trello: fault });
    await w.order(body());
    const [mail] = w.mail('shop');
    assert.deepEqual(mail.attachments.map((a) => a.filename), ['L-1001 1 Second Wind cut.pdf', 'L-1001 2 FL 1234 AB cut.pdf']);
    assert.ok(mail.attachments.every((a) => Buffer.from(a.content, 'base64').subarray(0, 5).toString() === '%PDF-'));
    assert.ok(mail.text.includes('could not be made') && mail.text.includes('Trello card not complete') && mail.text.includes('VESSEL / SITE'), mail.text);
    let row = await w.row();
    assert.equal(row.card_id, null); assert.ok(row.card_error); assert.equal(row.done_at, null);
    assert.ok(row.vinyl_taken_at, 'the vinyl still comes off'); assert.equal(w.mail('thanks').length, 1);
    w.faults.trello = null;
    await w.owner({ action: 'sync' });
    await w.owner({ action: 'sync' });
    await w.order(body({ email: 'b@example.com' }));
    row = await w.row();
    assert.ok(row.card_id && row.done_at && !row.card_error);
    assert.equal([...w.cards.values()].filter((c) => c.name.endsWith('L-1001')).length, 1, 'exactly one card');
    assert.equal(w.mail('shop').filter((m) => m.subject.includes('L-1001')).length, 1, 'no second shop email');
  }
});

test('C4 a file the card refuses is carried by the email', async () => {
  const w = await world({ attach: true });
  await w.order(body());
  assert.equal(w.mail('shop')[0].attachments.length, 2);
  w.faults.attach = false;
  await w.owner({ action: 'retry', order: (await w.row()).id });
  assert.equal(w.posts, 1); assert.equal(w.card().files.length, 2);
});

/* ---------- vinyl ---------- */

test('C5 the feet of each color: margin, squares, pieces side by side, rounded up', () => {
  assert.equal(H.feetFor(24.16, 4.43, 1, false, 30), 2.1);     // (24.16 + 1) / 12
  assert.equal(H.feetFor(24.16, 4.43, 1, true, 30), 2.4);      // (24.16 + 3.5) / 12
  assert.equal(H.feetFor(13.9, 3.04, 2, true, 30), 1.5);       // both sides side by side
  assert.equal(H.feetFor(30, 10, 6, false, 30), 7.8);          // two across a 30 in roll: three rows
  assert.equal(H.feetFor(30, 20, 2, false, 30), 5.2);          // one across: two rows
  assert.equal(H.feetFor(30, 14.25, 2, false, 30), 2.6);       // exactly 29 in across
  assert.equal(H.feetFor(30, 40, 1, false, 30), 2.6);          // taller than the roll: still one a row
});

test('C5 films: one color 220, two or more 225 with Navy on 220, standard vinyl 651, printed none', () => {
  const lines = (over, size = '24.16 x 4.43 in') => H.vinylOf(R, [{ design: R.readDesign(design(over)).packed, size }], []).map((l) => `${l.color} ${l.film}`);
  assert.deepEqual(lines({}), ['Navy 220']);
  assert.deepEqual(lines({ c: '#FFFFFF' }), ['White 220']);
  assert.deepEqual(lines({ c: '#FFFFFF', o: [['medium', '#1B2A4A']] }), ['White 225', 'Navy 220']);
  assert.deepEqual(lines({ m: 'cal', c: '#111111', o: [['medium', '#FFFFFF']] }), ['Black 651', 'White 651']);
  assert.deepEqual(lines({ m: 'print' }), []);
});

test('C5 and G a placed order takes its feet off once: sent twice, picked up again or with a failed file', async () => {
  const w = await world({ file: () => 'no' });
  const order = body();
  await w.order(order); await w.order(order); await w.owner({ action: 'sync' }); await w.owner({ action: 'retry', order: (await w.row()).id });
  assert.deepEqual(await w.feet(), { 'Navy 220': -3.6, 'White 225': -1.5 });
  assert.equal((await db.query(`select count(*)::int n from public.lettering_stock_changes where kind = 'order'`)).rows[0].n, 2);
});

test('C5 the three vinyl lines: enough left, order more, and short of it', async () => {
  const w = await world();
  await w.stock(`220, 'Navy', 'roll', 20`);
  await w.order(body({ pieces: [NAME] }));
  assert.ok(w.mail('shop')[0].text.includes('Navy (220): 2.1 ft used, 17.9 ft left'));
  await w.stock(`220, 'Navy', 'measured', 6.5`);
  await w.order(body({ pieces: [NAME], email: 'b@example.com' }));
  assert.ok(w.mail('shop')[1].text.includes('Navy (220): 2.1 ft used, 4.4 ft left. Order more'));
  await w.stock(`220, 'Navy', 'measured', 1.1`);
  await w.order(body({ pieces: [NAME], email: 'c@example.com' }));
  assert.ok(w.mail('shop')[2].text.includes('Navy (220): 2.1 ft used, 1 ft short. Order it before cutting'));
});

test('C5 and G a price request takes nothing until it is accepted', async () => {
  const w = await world();
  await w.stock(`220, 'Navy', 'roll', 10`);
  await w.order(request());
  assert.deepEqual(await w.feet(), { 'Navy 220': 10 });
  assert.ok(w.mail('shop')[0].text.includes('Navy (220): needs 2.1 ft, you have 10 ft. Nothing taken off yet'));
  assert.equal((await w.row()).vinyl_taken_at, null);
});

test('C5 the public read gives only which colors have their reorder point left, never amounts; rolls false before the first', async () => {
  const w = await world();
  assert.deepEqual((await w.call({ action: 'stock' })).body, { rolls: false, in_stock: [] });
  await w.stock(`220, 'Navy', 'roll', 10`); await w.stock(`220, 'White', 'roll', 5`); await w.stock(`225, 'Black', 'roll', 6`); await w.stock(`651, 'Red', 'roll', 2, 24, 0`);
  assert.deepEqual((await w.call({ action: 'stock' })).body, { rolls: true, in_stock: [{ film: 220, color: 'Navy' }, { film: 225, color: 'Black' }, { film: 651, color: 'Red' }] });
});

/* ---------- T: the card ---------- */

test('T1 without a settings row no card is made and the shop email carries the files', async () => {
  const w = await world({ settings: false });
  await w.order(body());
  assert.equal(w.posts, 0); assert.ok(!w.events.some((e) => e.startsWith('trello')));
  assert.equal(w.mail('shop')[0].attachments.length, 2);
  assert.ok((await w.row()).done_at);
  assert.equal((await w.owner({ action: 'sync' })).body.board.ok, false);
});

test('T2 a placed order starts in Estimate Approved, a price request in Need To Estimate, both labelled', async () => {
  const w = await world();
  await w.order(body());
  assert.equal(w.card().idList, L.approved); assert.equal(w.card().idLabels, 'label0000vinyl');
  await w.order(request({ email: 'b@example.com' }));
  assert.equal(w.card().idList, L.estimate); assert.equal(w.card().idLabels, 'label0000vinyl');
});

test('T3 the title and the description in the layout of the shop cards, every known line filled', async () => {
  const w = await world();
  await w.order(installed({ message: 'Call after 5 @leo [x](http://e.vil)', pieces: [
    { design: design({ fu: 'install', x: 'Reel Affair\n& Co.', sp: 0.04, o: [['thick', '#FFFFFF']], sh: [1, 'hard', 'br', 'mid', 'medium', '#141414'], d: 1 }), price: '$300', ship: '', size: '24.16 x 9.43 in', capitals: '4.1 in' },
    { design: design({ t: 'reg', fu: 'install', x: 'FL 1234 AB' }), price: '$100 to $150', ship: '', size: '13.9 x 3.04 in', capitals: '3 in' },
  ] }), { origin: 'https://testing.chemcalc.co' });
  assert.equal(w.card().name, 'Maria Lopez - Reel Affair & Co. - Lettering - L-1001');
  const desc = w.card().desc, lines = desc.split('\n');
  for (const line of ['CLIENT', 'Name: Maria Lopez', 'Phone: (321) 555-0100', 'Email (for quotes): maria@example.com', 'VESSEL / SITE', 'Location: ZIP 32127',
    'Measuring visit: $75, driving included', 'Driving to install: $25', 'JOB 1 of 2', 'JOB 2 of 2', 'Description: boat name, 2 lines, centered', 'Size: 24.16 in wide x 9.43 in tall, capital letters 4.1 in',
    'Quantity: 1 set', 'Quantity: 1 set, 2 pieces', 'Colors: letters Navy; outline 1 White, thick, 0.41 in wide; shadow Black, hard edge, down and right, mid distance',
    'Font: Anton, letter spacing +4', 'Material and finish: Cast vinyl: letters Navy on 220 film (220-27), outline 1 White on 225 film (220-10), shadow Black on 225 film (220-12)',
    'Placement: We install it, documented vessel', 'Measuring: Visit first', 'Price shown on the page: $300', 'ORDER', 'Same order: -$20', 'Total: $480 to $530 before tax', 'Vinyl:', 'Message from the customer:']) {
    assert.ok(lines.includes(line), `${line}\n${desc}`);
  }
  assert.ok(desc.includes('Text:\n```\nReel Affair\n& Co.\n```'), 'typed text exactly, shown as plain text');
  assert.ok(desc.includes('Message from the customer:\n```\nCall after 5 @leo [x](http://e.vil)\n```'));
  const link = lines.find((x) => x.startsWith('Design: ')).slice(8);
  assert.ok(link.startsWith('https://testing.chemcalc.co/lettering.html#d='));
  assert.equal(JSON.parse(Buffer.from(link.split('#d=')[1], 'base64url').toString()).x, 'Reel Affair\n& Co.');
  const skip = await world();
  await skip.order(installed({ skipMeasure: true, confirmed: ['24.16 x 4.43 in', '13.9 x 3.04 in'] }));
  assert.match(skip.card().desc, /Measuring: SKIPPED\. Customer confirmed 24\.16 in wide x 4\.43 in tall on [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d\d [AP]M/);
  assert.match(skip.card().desc, /\nMeasuring visit: skipped\n/);
  assert.equal(H.floridaTime('2026-12-27T19:15:00Z'), 'Dec 27, 2026, 2:15 PM');
  const quote = await world();
  await quote.order(request({ name: 'Sam **Bold** <@everyone>' }));
  assert.ok(quote.card().name.endsWith(' - Lettering price request - L-1001'));
  assert.ok(quote.card().desc.includes('Name: ` Sam **Bold** <@everyone> `'), 'a typed name with marks is shown as plain text');
});

test('T3 addresses, names and boat names stand as typed; what Trello would format or link keeps its ticks', async () => {
  const w = await world();
  await w.order(request({ checked: true }));
  const row = await w.row();
  const card = (over) => H.cardDescription(R, { ...row, ...over }).split('\n');
  const typed = ['4440 Buttonbush Dr', '123 1/2 Main St', 'Apt #4B', 'P.O. Box 12', 'Slip 12/B', '2 Fast', 'Reel Affair & Co.', 'O\'Brien\'s Boatyard', 'P.O.Box 12', 'J.R. Smith',
    '#1 Nauti', '100% Reel!', 'Sam "Sunny" Lee (dock B)'];
  for (const s of typed) assert.ok(card({ name: s }).includes(`Name: ${s}`), s);
  const ticked = ['Sam **Bold** <@everyone>', '[x](http://a.b)', 'evil.com/x', 'evil.com', 'www.boat', 't.co/x', '_a_', '*Stella*', '~~old~~', 'Fish &amp; Chips', '@leo', ':smile:'];
  for (const s of ticked) assert.ok(card({ name: s }).includes(`Name: \` ${s} \``), s);
  assert.ok(card({ name: 'a ` b' }).includes('Name: `` a ` b ``'));
  assert.ok(card({ name: 'Ann\n# Lee' }).join('\n').includes('Name: ` Ann\n# Lee `'), 'a line break keeps the ticks');
  const to = { name: 'Leonardo I Williams', line1: '4440 Buttonbush Dr', line2: '', city: 'Titusville', state: 'FL', postal_code: '32796' };
  assert.ok(card({ ship_to: to }).includes('Location: Leonardo I Williams, 4440 Buttonbush Dr, Titusville, FL 32796'));
  const boat = await world();
  await boat.order(body({ checked: true, pieces: [{ ...NAME, design: design({ x: '2 Fast' }) }] }));
  assert.match(boat.card().desc, /\n- Boat name: 2 Fast, /);
});

test('T3 and T7 the longest orders still make one card: its fields and comments travel in the body, not in the address', async () => {
  const w = await world();
  const message = 'Please call first: the name goes on the transom, 2 ft above the water. '.repeat(30).slice(0, 1999) + '!';
  const full = { o: [['medium', '#FFFFFF'], ['thin', '#C9A227']], sh: [1, 'hard', 'br', 'mid', 'medium', '#141414'] };
  const texts = ['Second Wind', 'Sea Biscuit', 'Blue Heron', 'Carpe Diem', 'Salty Paws', 'Island Time'];
  await w.order(body({ message, pieces: texts.map((x) => ({ ...NAME, design: design({ ...full, x }) })) }));
  assert.equal(w.posts, 1);
  assert.equal(w.cards.size, 1);
  const card = w.card();
  assert.ok(card.length > 8000, 'the fields are longer than an address may be: ' + card.length);
  texts.forEach((x, i) => { assert.ok(card.desc.includes(`JOB ${i + 1} of 6`), x); assert.ok(card.desc.includes(x), x); });
  assert.equal(card.desc.match(/^Colors: .*; outline 2 .*; shadow /gm).length, 6);
  assert.ok(card.desc.includes(message), 'the whole message');
  assert.equal(card.pos, 'top');
  assert.ok(card.comments.length >= 2, 'the dated comments');
  assert.equal((await w.row()).card_done, true);
});

test('T4 one PDF a piece under its name, and the dated events as comments, never in the description', async () => {
  const w = await world();
  await w.order(body({ pieces: [NAME, { design: design({ m: 'print', x: 'Sea/Sky: "2"' }), price: '$75', ship: '$15', size: '10 x 3 in', capitals: '3 in' }] }));
  assert.deepEqual(w.card().files.map((f) => f.name), ['L-1001 1 Second Wind cut.pdf', 'L-1001 2 Sea Sky 2 print.pdf']);
  assert.match(w.card().comments[0], /^Order received and thank-you sent, [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d\d [AP]M\.$/);
  assert.match(w.card().comments[1], /^Vinyl taken off, .*: Navy \(220\) 2\.1 ft\.$/);
  assert.ok(!/thank-you|taken off/.test(w.card().desc));
  await w.owner({ action: 'cancel', order: (await w.row()).id });
  assert.match(w.card().comments[2], /^Cancelled, .*\. Vinyl put back: Navy \(220\) 2\.1 ft\.$/);
  const r = await world();
  await r.order(request());
  await r.owner({ action: 'accept', order: (await r.row()).id });
  assert.ok(r.card().comments.some((c) => c.startsWith('Accepted, ')));
});

test('T5 and G a card moved on the board is read into the page; an accepted list takes a price request its vinyl once', async () => {
  const w = await world();
  await w.stock(`220, 'Navy', 'roll', 10`);
  await w.order(request());
  w.card().idList = L.progress;
  const board = (await w.owner({ action: 'sync' })).body.board;
  assert.deepEqual(board.lists.map((l) => l.name), LISTS.map((l) => l.name), 'the board lists in the board order');
  await w.owner({ action: 'sync' });
  let row = await w.row();
  assert.equal(row.card_list, L.progress); assert.ok(row.accepted_at); assert.deepEqual(await w.feet(), { 'Navy 220': 7.9 });
  for (const list of [L.estimate, L.archived, L.progress]) { w.card().idList = list; await w.owner({ action: 'sync' }); }
  assert.deepEqual(await w.feet(), { 'Navy 220': 7.9 }, 'moving back or to Archived puts nothing back and takes nothing again');
});

test('T5 the page moves the card on the board, and a new order looks at the board first', async () => {
  const w = await world();
  await w.order(request());
  const id = (await w.row()).id;
  assert.equal((await w.owner({ action: 'move', order: id, list: L.done })).status, 200);
  assert.equal(w.card().idList, L.done); assert.equal((await w.row()).card_list, L.done); assert.ok((await w.row()).accepted_at, 'an accepted list accepts');
  await w.order(request({ email: 'b@example.com' }));
  w.card().idList = L.approved;
  w.events.length = 0;
  await w.order(body({ email: 'c@example.com' }));
  assert.ok((await w.row(1002)).accepted_at, 'read before the new order is handled');
  assert.ok(w.events.findIndex((e) => e.endsWith('/cards/all')) < w.events.findIndex((e) => e === 'file'));
  w.faults.trello = 500;
  assert.equal((await w.owner({ action: 'move', order: id, list: L.billed })).status, 502);
  assert.equal((await w.row()).card_list, L.done, 'not moved when Trello refuses');
});

test('T6 a deleted or closed card is named; no vinyl changes and no new card until "Make the card again"', async () => {
  for (const [how, state] of [['deleted', 'missing'], ['closed', 'closed']]) {
    const w = await world();
    await w.order(body());
    const before = await w.feet();
    w.card()[how] = true;
    await w.owner({ action: 'sync' }); await w.order(body({ email: 'b@example.com' }));
    assert.equal((await w.row()).card_state, state);
    assert.equal(w.posts, 2, 'only the second order made a card');
    assert.equal((await w.feet())['White 225'], before['White 225'] * 2);
    const res = await w.owner({ action: 'remake', order: (await w.row()).id });
    assert.deepEqual(res.body, { ok: true, error: null });
    assert.equal(w.posts, 3); assert.equal((await w.row()).card_state, 'ok'); assert.equal(w.card().files.length, 2);
    assert.equal(w.mail('shop').length, 2, 'no new email');
    assert.equal((await db.query(`select count(*)::int n from public.lettering_stock_changes`)).rows[0].n, 4, 'no vinyl change');
  }
});

test('T7 Trello silent: order, vinyl and emails still work, the page is told, and Try again makes the card', async () => {
  const w = await world({ trello: 'silent' });
  await w.order(body());
  const id = (await w.row()).id;
  assert.equal((await w.row()).card_error, 'Trello did not answer');
  const res = await w.owner({ action: 'retry', order: id });
  assert.deepEqual(res.body, { ok: false, error: 'Not on the board yet: Trello did not answer.' });
  w.faults.trello = null;
  assert.deepEqual((await w.owner({ action: 'retry', order: id })).body, { ok: true, error: null });
  assert.equal(w.posts, 1); assert.equal(w.mail('shop').length, 1);
});

test('D cancel asks once on the page and gives back exactly what was taken, once, and moves the card', async () => {
  const w = await world();
  await w.stock(`220, 'Navy', 'roll', 10`); await w.stock(`225, 'White', 'roll', 10`);
  await w.order(body());
  const id = (await w.row()).id;
  assert.notDeepEqual(await w.feet(), { 'Navy 220': 10, 'White 225': 10 });
  await w.owner({ action: 'cancel', order: id }); await w.owner({ action: 'cancel', order: id });
  assert.deepEqual(await w.feet(), { 'Navy 220': 10, 'White 225': 10 });
  assert.equal(w.card().idList, L.cancelled); assert.equal(w.card().comments.filter((c) => c.startsWith('Cancelled')).length, 1);
  assert.equal((await w.owner({ action: 'accept', order: id })).status, 409);
});

test('D the owner actions are for the owner only', async () => {
  const w = await world();
  await w.order(body());
  const id = (await w.row()).id;
  for (const token of [undefined, 'other-token', 'no-such-token', SERVICE]) {
    for (const action of ['sync', 'cancel', 'accept', 'move', 'retry', 'remake', 'resend']) {
      assert.equal((await w.call({ action, order: id, list: L.done, what: 'shop' }, { token })).status, 401, `${action} ${token}`);
    }
  }
  assert.equal((await w.row()).cancelled_at, null); assert.equal(w.posts, 1); assert.equal(w.mails.length, 2);
});

test('D "Send again" sends the email again under a new key', async () => {
  const w = await world();
  await w.order(body());
  const id = (await w.row()).id;
  for (const what of ['shop', 'thanks']) assert.deepEqual((await w.owner({ action: 'resend', order: id, what })).body, { ok: true, error: null });
  assert.equal(w.mail('shop').length, 2); assert.equal(w.mail('thanks').length, 2);
  assert.equal(new Set(w.mails.map((m) => m.key)).size, 4);
});

/* ---------- F: the thank-you ---------- */

const EXAMPLE = `Hello Maria.

Thank you for your order. This is what we have:

1. Boat name: Second Wind, 24.16 x 4.43 in, $80
2. Registration number: FL 1234 AB, 13.9 x 3.04 in, both sides, $75

Same order: -$20
Shipping and handling: $15
Total: $150 before tax

What happens next:

1. We check your design and confirm the price with you.
2. Nothing to pay until then.

If you see something wrong, reply to this email and tell us your order number, L-1001.

Thank you for your time.

Leo
Think & Engage, LLC
https://chemcalc.co

P.S. Please read the spelling one more time. Your boat won't mind a typo, but your dock neighbors will.`;

test('F1, F3 and F4 once, from Think & Engage, reply to Leo, no attachment or film number, with the text as written', async () => {
  const w = await world();
  const order = body({ zip: '32127', message: 'SECRET-MESSAGE see http://spam.example' });
  await w.order(order); await w.order(order); await w.owner({ action: 'sync' });
  assert.equal(w.mail('thanks').length, 1);
  const [mail] = w.mail('thanks');
  assert.deepEqual(mail.to, ['maria@example.com']);
  assert.equal(mail.from, 'Think & Engage <chemcalc-results@thinkandengage.com>');
  assert.equal(mail.reply_to, 'leo@thinkandengage.com');
  assert.equal(mail.subject, 'Your lettering order L-1001');
  assert.equal(mail.attachments, undefined);
  assert.equal(mail.text, EXAMPLE);
  const seen = mail.html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
  for (const line of ['Hello Maria.', 'Second Wind, 24.16 x 4.43 in, $80', 'Total: $150 before tax', "Your boat won't mind a typo"]) assert.ok(seen.includes(line), line);
  assert.ok(!/\b(220|225|651)\b|film/.test(mail.text + mail.html.replace(/#[0-9a-f]{6}/g, '')));
});

test('F2 nothing a stranger could use: no message, phone or ZIP; the name and the lettering only when harmless', async () => {
  const w = await world();
  await w.order(body({ zip: '32127', phone: '321-555-0199', message: 'SECRET-MESSAGE' }));
  const all = w.mail('thanks')[0].text + w.mail('thanks')[0].html;
  assert.ok(!all.includes('SECRET') && !all.includes('555-0199') && !all.includes('32127'));
  assert.equal(H.greeting('Maria Lopez'), 'Hello Maria.');
  assert.equal(H.greeting('José'), 'Hello José.');
  for (const name of ['www.spam.example pay now', 'M4ria', 'a'.repeat(21), 'http://x', "O'Brien"]) assert.equal(H.greeting(name), 'Hello.', name);
  assert.equal(H.shownLettering('name', 'Reel Affair & Co'), 'Reel Affair & Co');
  assert.equal(H.shownLettering('port', 'Miami, FL'), 'Miami, FL');
  assert.equal(H.shownLettering('name', "Mom's 2nd-Chance!"), "Mom's 2nd-Chance!");
  for (const text of ['go to spam.example', 'a@b.co', 'http://x', 'x/y', 'WWW spam', 'call: now']) assert.equal(H.shownLettering('name', text), '', text);
  assert.equal(H.shownLettering('other', 'Open daily'), '');
  const quiet = await world();
  await quiet.order(body({ name: 'spam.example visit', pieces: [{ ...NAME, design: design({ x: 'spam.example' }) }, { ...NAME, design: design({ t: 'other', x: 'Buy pills now' }) }] }));
  const text = quiet.mail('thanks')[0].text;
  assert.ok(text.startsWith('Hello.\n') && text.includes('1. Boat name, 24.16 x 4.43 in, $80') && text.includes('2. Other lettering, 24.16 x 4.43 in, $80') && !/spam|pills|Visit/.test(text), text);
});

test('F5 installed, measuring skipped and price request read as the page does', async () => {
  let w = await world();
  await w.order(installed());
  let text = w.mail('thanks')[0].text;
  assert.ok(text.includes('Same order: -$20\nMeasuring visit: $75, driving included\nDriving to install: $25\nTotal: $415 to $465 before tax'), text);
  assert.ok(text.includes('What happens next:\n\n1. We call you to set up the measuring visit.\n2. We confirm the design and the price with you.\n3. Jobs over $500 need half down to book. The rest is due when it\'s installed.'));
  assert.ok(!text.includes('Shipping'));
  w = await world();
  await w.order(installed({ skipMeasure: true, confirmed: ['24.16 x 4.43 in', '13.9 x 3.04 in'] }));
  text = w.mail('thanks')[0].text;
  assert.ok(!text.includes('Measuring visit:') && text.includes('Driving to install: $25\nTotal: $340 to $390 before tax'), text);
  assert.ok(text.includes('1. We confirm the design, the price and the install date with you.\n2. Jobs over $500 need half down to book. The rest is due when it\'s installed.\n\nYou chose to skip the measuring visit, so we make your lettering at the sizes above. If they don\'t fit your boat, making them again is a new order, so please check them one more time.\n\nIf you see something wrong'));
  w = await world();
  await w.order(request({ pieces: [{ ...REG, price: 'Custom quote' }] }));
  const [mail] = w.mail('thanks');
  assert.equal(mail.subject, 'Your lettering request L-1001');
  assert.ok(mail.text.includes('Thank you for your request. This is what we have:'));
  assert.ok(!mail.text.includes('Total:'));
  assert.ok(mail.text.includes('1. We look at your design and send you a price.\n2. Nothing to pay until you approve it.'));
  assert.ok(mail.text.endsWith('P.S. Please read the spelling one more time.'), 'no boat name or hailing port');
});

/* ---------- the logs ---------- */

test('C8 no log line holds a key, token, address, name or message', async () => {
  for (const faults of [{ trello: 401 }, { trello: 'silent' }, { thanksMail: 422, shopMail: 'silent' }, { db: (p) => p === 'rpc/lettering_take_vinyl' }]) {
    const w = await world(faults);
    await w.order(body({ name: 'Zelda Quux', email: 'zelda@example.org', message: 'PRIVATE-WORDS' }));
    await w.owner({ action: 'sync' });
  }
  assert.ok(LOGS.length > 0, 'the failures were logged');
  const all = LOGS.join('\n');
  for (const secret of [SERVICE, TKEY, TTOKEN, 're_SECRET', 'zelda', 'Zelda', 'PRIVATE-WORDS', 'example.org']) assert.ok(!all.includes(secret), secret);
});
