// node --test tools/verify/lettering_payments.test.mjs
// Paying for a lettering order, through lettering-order and stripe-webhook, with the real lettering-file behind them.
// The database is a local PGlite with both real migrations, installed in supabase/migrations/proposed/trello_vault by
// `npm ci`. Stripe, Resend, Trello and the sign-in service are stand-ins.
// Nothing leaves this computer and no Stripe page is opened.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as R from '../../supabase/functions/lettering-order/rules.ts';
import * as H from '../../supabase/functions/lettering-order/handler.ts';
import * as P from '../../supabase/functions/lettering-order/payments.ts';
import * as W from '../../supabase/functions/stripe-webhook/handler.ts';
import * as FileH from '../../supabase/functions/lettering-file/handler.ts';
import { drawPiece, measurePiece } from '../../supabase/functions/lettering-file/draw.mjs';

const at = (p) => fileURLToPath(new URL('../../' + p, import.meta.url));
const require = createRequire(new URL('../../supabase/migrations/proposed/trello_vault/package.json', import.meta.url));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const sql = (p) => readFileSync(at('supabase/migrations/proposed/' + p), 'utf8');
const FIRST = sql('lettering_orders/20261228090000_lettering_orders.sql');
const SECOND = sql('lettering_payments/20261228120000_lettering_payments.sql');

async function database(...migrations) {
  const db = new PGlite();
  await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth; create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;`);
  for (const m of migrations) await db.exec(m);
  return db;
}
const DB = await database(FIRST, SECOND);

const SERVICE = 'service-key-SECRET', TKEY = 'trellokey123', TTOKEN = 'trellotoken-SECRET';
const LIVE = 'sk_live_' + 'x'.repeat(20) + 'SECRET', TEST = 'sk_test_' + 'y'.repeat(20) + 'SECRET', WHSEC = 'whsec_SECRET';
const ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: SERVICE, RESEND_API_KEY: 're_SECRET', STRIPE_SECRET_KEY: LIVE, STRIPE_TEST_SECRET_KEY: TEST };
const LISTS = [['estimate', 'Need To Estimate'], ['sent', 'Estimate Sent'], ['approved', 'Estimate Approved'], ['progress', 'In Progress'], ['cancelled', 'Cancelled']]
  .map(([k, name], i) => ({ id: 'list0000' + k, name, pos: (i + 1) * 100 }));
const L = Object.fromEntries(LISTS.map((l) => [l.id.slice(8), l.id]));
const OWNER_ID = '00000000-0000-4000-8000-00000000000a';
const LOGS = [];
for (const level of ['error', 'warn', 'log']) { const was = console[level]; console[level] = (...a) => { LOGS.push(a.map(String).join(' ')); if (process.env.SHOW_LOGS) was(...a); }; }
const ANSWERS = [];

/* ---------- PostgREST over the real tables, as the service role ---------- */

async function restCall(db, path, init) {
  const cut = path.indexOf('?'), table = cut < 0 ? path : path.slice(0, cut), query = cut < 0 ? '' : path.slice(cut + 1);
  const run = (text, values) => db.transaction(async (tx) => { await tx.exec('set local role service_role'); return tx.query(text, values); });
  if (table.startsWith('rpc/')) {
    const fn = table.slice(4), args = JSON.parse(init.body), names = Object.keys(args);
    const values = names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]));
    return (await run(`select to_json(public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})) r`, values)).rows[0].r;
  }
  if (init.method === 'POST') {
    const row = JSON.parse(init.body), cols = Object.keys(row).join(', ');
    return (await run(`with x as (insert into public.${table} (${cols}) select ${cols} from jsonb_populate_record(null::public.${table}, $1::jsonb) returning *) select coalesce(json_agg(x), '[]') r from x`, [JSON.stringify(row)])).rows[0].r;
  }
  const params = new URLSearchParams(query), values = [], where = [];
  const cond = (col, v) => {
    if (v === 'is.null') return `${col} is null`;
    if (v === 'not.is.null') return `${col} is not null`;
    const [op, ...rest] = v.split('.');
    if (op === 'in') {
      const list = rest.join('.').slice(1, -1).split(',').map((x) => x.replace(/^"|"$/g, ''));
      return `${col}::text in (${list.map((x) => { values.push(x); return '$' + values.length; }).join(', ')})`;
    }
    values.push(rest.join('.'));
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
    await run(`update public.${table} o set ${cols.map((c) => `${c} = r.${c}`).join(', ')} from jsonb_populate_record(null::public.${table}, $${values.length}::jsonb) r where ${where.map((w) => 'o.' + w).join(' and ')}`, values);
    return null;
  }
  const order = params.get('order') ? ' order by ' + params.get('order').split(',').map((x) => x.replace('.', ' ')).join(', ') : '';
  const limit = params.get('limit') ? ' limit ' + Number(params.get('limit')) : '';
  return (await run(`select coalesce(json_agg(t), '[]') r from (select ${params.get('select') || '*'} from public.${table}${where.length ? ' where ' + where.join(' and ') : ''}${order}${limit}) t`, values)).rows[0].r;
}

/* ---------- the stand-ins ---------- */

async function world({ db = DB, listSent = true, env = ENV, ...faults } = {}) {
  if (db === DB) await db.exec('delete from public.lettering_payments');
  await db.exec('delete from public.lettering_orders; delete from public.lettering_colors; delete from public.lettering_stock_changes; delete from public.lettering_settings;');
  await db.exec('alter sequence public.lettering_number restart');
  await db.query(`insert into public.lettering_settings (trello_user, board_id, list_order, list_request, accepted_lists, list_cancelled, label_id) values ($1, 'board00000001', $2, $3, $4, $5, 'label0000vinyl')`,
    [OWNER_ID, L.approved, L.estimate, [L.approved, L.progress], L.cancelled]);
  if (listSent && db === DB) await db.query('update public.lettering_settings set list_sent = $1', [L.sent]);
  const w = {
    faults, events: [], mails: [], keys: new Map(), cards: new Map(), nextCard: 1, work: [], stripe: [], sessions: new Map(), customers: new Map(), intents: new Map(), idem: new Map(), n: 0, env,
  };
  const trello = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace('/1', ''), method = init.method, q = Object.fromEntries(u.searchParams);
    w.events.push(`trello ${method} ${path}`);
    const sent = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
    let m;
    if (/^\/boards\/[^/]+\/lists$/.test(path)) return Response.json(LISTS);
    if (/^\/boards\/[^/]+\/cards\/(open|all)$/.test(path)) return Response.json([...w.cards.values()]);
    if (path === '/cards' && method === 'POST') {
      const card = { id: 'card0000000' + w.nextCard++, name: sent.name, desc: sent.desc, idList: sent.idList, closed: false, files: [], comments: [], shortUrl: 'https://trello.com/c/abc' + w.nextCard };
      w.cards.set(card.id, card);
      return Response.json(card);
    }
    const card = w.cards.get((m = /^\/cards\/([^/]+)/.exec(path))[1]);
    if (!card) return new Response('not found', { status: 404 });
    if (path.endsWith('/attachments') && method === 'GET') return Response.json(card.files.map((name) => ({ name })));
    if (path.endsWith('/attachments')) { card.files.push(init.body.get('name')); return Response.json({ id: 'att' }); }
    if (path.endsWith('/actions')) return Response.json(card.comments.map((text) => ({ data: { text } })));
    if (path.endsWith('/actions/comments')) { card.comments.push(sent.text); return Response.json({ id: 'action' }); }
    if (method === 'GET') return Response.json({ desc: card.desc });
    if (method === 'PUT') { if (q.idList) card.idList = q.idList; if (sent.desc !== undefined) card.desc = sent.desc; return Response.json(card); }
    throw new Error('unexpected Trello call ' + method + ' ' + path);
  };
  const resend = async (init) => {
    const key = init.headers['Idempotency-Key'], message = JSON.parse(init.body);
    w.events.push('mail ' + key.replace(/^lettering-/, '').split('-')[0]);
    if (w.faults.mail) return Response.json({ name: 'validation_error' }, { status: w.faults.mail });
    if (w.keys.has(key)) return w.keys.get(key) === init.body ? Response.json({ id: 'same' }) : Response.json({ name: 'invalid_idempotent_request' }, { status: 409 });
    w.keys.set(key, init.body); w.mails.push({ key, ...message });
    return Response.json({ id: 'mail' });
  };
  // Stripe: customers, Checkout Sessions and PaymentIntents, with idempotency keys.
  const stripeCall = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace('/v1', ''), method = init.method, headers = init.headers;
    const form = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : {};
    const key = headers.Authorization.replace('Bearer ', ''), idem = headers['Idempotency-Key'];
    w.stripe.push({ method, path, key, version: headers['Stripe-Version'], idem, form, query: u.search });
    w.events.push(`stripe ${method} ${path}`);
    const fault = w.faults.stripe?.(method, path);
    if (fault === 'silent') throw new TypeError('fetch failed ' + url);
    if (fault) return Response.json({ error: { code: 'api_error', message: 'key ' + key } }, { status: fault });
    if (idem && w.idem.has(idem)) return Response.json(w.idem.get(idem));
    const answer = (body) => { if (idem) w.idem.set(idem, body); return Response.json(body); };
    const live = key.startsWith('sk_live_');
    let m;
    if (path === '/customers' && method === 'POST') { const c = { id: 'cus_' + ++w.n, ...form }; w.customers.set(c.id, c); return answer(c); }
    if (path === '/checkout/sessions' && method === 'POST') {
      let subtotal = 0;
      for (let i = 0; `line_items[${i}][quantity]` in form; i++) subtotal += Number(form[`line_items[${i}][price_data][unit_amount]`]) * Number(form[`line_items[${i}][quantity]`]);
      const shipping = Number(form['shipping_options[0][shipping_rate_data][fixed_amount][amount]'] ?? 0);
      const id = `cs_${live ? 'live' : 'test'}_${String(++w.n).padStart(10, '0')}`;
      const session = {
        id, url: 'https://checkout.stripe.test/c/' + id, status: 'open', payment_status: 'unpaid', currency: 'usd', livemode: live,
        metadata: { kind: form['metadata[kind]'], order_id: form['metadata[order_id]'], payment_id: form['metadata[payment_id]'] },
        amount_subtotal: subtotal, shipping_cost: shipping ? { amount_subtotal: shipping } : null, total_details: { amount_tax: 0 }, amount_total: subtotal + shipping, payment_intent: null,
      };
      w.sessions.set(id, session);
      return answer(session);
    }
    if ((m = /^\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(path))) {
      const session = w.sessions.get(m[1]);
      if (!session) return Response.json({ error: { code: 'resource_missing' } }, { status: 404 });
      if (m[2]) {
        if (session.status !== 'open') return Response.json({ error: { code: 'checkout_session_not_open' } }, { status: 400 });
        session.status = 'expired'; session.url = null;
      }
      return Response.json(session);
    }
    if ((m = /^\/payment_intents\/([^/]+)$/.exec(path))) return Response.json({ id: m[1], latest_charge: { amount_refunded: w.intents.get(m[1]) ?? 0 } });
    throw new Error('unexpected Stripe call ' + method + ' ' + path);
  };
  const fileDeps = {
    env: { SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, fonts: new Map(), readDesign: R.readDesign, draw: drawPiece, measure: measurePiece,
    fetch: async (url) => new Response(readFileSync(at('testing/vendor/lettering-fonts/' + url.split('/').pop()))),
  };
  const fetch = async (url, init = {}) => {
    if (url.startsWith('https://db.test/rest/v1/')) {
      const path = url.slice('https://db.test/rest/v1/'.length);
      if (path === 'rpc/trello_read_credentials') return Response.json([{ api_key: TKEY, token: TTOKEN }]);
      let out;
      try {
        out = await restCall(db, path, init);
      } catch (e) {
        if (process.env.SHOW_LOGS) process.stdout.write(`rest ${path}: ${e.message}\n`);
        return new Response('{"message":"refused"}', { status: e.code === '23505' ? 409 : 400 });
      }
      return out === null ? new Response(null, { status: 204 }) : Response.json(out);
    }
    if (url === 'https://db.test/auth/v1/user') {
      return init.headers.Authorization === 'Bearer owner-token' ? Response.json({ app_metadata: { role: 'owner' } }) : new Response('{}', { status: 401 });
    }
    if (url === 'https://db.test/functions/v1/lettering-file') {
      const body = JSON.parse(init.body);
      w.events.push(body.measure ? 'measure' : 'file');
      if (body.measure && w.faults.measure) { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; }
      return FileH.handle(new Request(url, init), fileDeps);
    }
    if (url === 'https://db.test/functions/v1/lettering-order') return H.handle(new Request(url, init), w.deps);
    if (url === 'https://api.resend.com/emails') return resend(init);
    if (url.startsWith('https://api.trello.com/1/')) return trello(url, init);
    if (url.startsWith('https://api.stripe.com/v1/')) return stripeCall(url, init);
    throw new Error('unexpected address ' + url);
  };
  w.fetch = fetch;
  w.deps = { env, fetch, rules: R, background: (p) => w.work.push(p) };
  w.settle = async () => { while (w.work.length) await w.work.shift(); };
  w.call = async (body, { token, origin = 'https://chemcalc.co', ip = '203.0.113.7' } = {}) => {
    const headers = { Origin: origin, 'x-forwarded-for': ip, ...(token ? { Authorization: 'Bearer ' + token } : {}) };
    const res = await H.handle(new Request('https://db.test/functions/v1/lettering-order', { method: 'POST', headers, body: JSON.stringify(body) }), w.deps);
    const out = { status: res.status, body: await res.json() };
    ANSWERS.push({ action: body.action, ...out });
    return out;
  };
  w.send = async (body, options) => { const res = await w.call(body, options); await w.settle(); return res; };
  w.owner = async (body) => w.send(body, { token: 'owner-token' });
  w.row = async (number = 1001) => (await restCall(db, `lettering_orders?select=*&number=eq.${number}`, {}))[0];
  w.payments = async () => (await restCall(db, 'lettering_payments?select=*&order=created_at.asc', {}));
  w.count = async () => (await db.query('select count(*)::int n from public.lettering_orders')).rows[0].n;
  w.feet = async () => Object.fromEntries((await db.query('select color, film, feet_left::float f from public.lettering_colors order by film, color')).rows.map((r) => [`${r.color} ${r.film}`, r.f]));
  w.card = () => [...w.cards.values()].at(-1);
  w.shopMail = () => w.mails.filter((m) => m.to[0] === H.SHOP_TO);
  w.customerMail = () => w.mails.filter((m) => m.to[0] !== H.SHOP_TO);
  w.open = () => [...w.sessions.values()].filter((s) => s.status === 'open');
  w.created = () => w.stripe.filter((c) => c.method === 'POST' && c.path === '/checkout/sessions');
  // the customer pays on Stripe's page: 6.5 percent tax, and for a shipped order the address typed there
  w.pays = (session = [...w.sessions.values()].at(-1)) => {
    const shipping = session.shipping_cost?.amount_subtotal ?? 0, tax = Math.round((session.amount_subtotal + shipping) * 0.065);
    Object.assign(session, { status: 'complete', payment_status: 'paid', url: null, payment_intent: 'pi_' + session.id.slice(-6), total_details: { amount_tax: tax }, amount_total: session.amount_subtotal + shipping + tax });
    if (!w.stripe.some((c) => c.form.customer && c.form['metadata[payment_id]'] === session.metadata.payment_id)) {
      session.collected_information = { shipping_details: { name: 'Maria Q Lopez', address: { line1: '12 Harbor Way', line2: null, city: 'Edgewater', state: 'FL', postal_code: '32132', country: 'US' } } };
    }
    return session;
  };
  w.returns = (session) => w.send({ action: 'paid', session: session.id });
  w.webhook = async (session, { type = 'checkout.session.completed', object } = {}) => {
    const payload = JSON.stringify({ id: 'evt_1', type, data: { object: object ?? { object: 'checkout.session', id: session.id, mode: 'payment', metadata: session.metadata } } });
    const stamp = Math.floor(Date.now() / 1000);
    const env2 = { SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE, STRIPE_SECRET_KEY: LIVE, STRIPE_WEBHOOK_SECRET: WHSEC };
    const res = await W.handle(new Request('https://db.test/functions/v1/stripe-webhook', { method: 'POST', headers: { 'stripe-signature': `t=${stamp},v1=${createHmac('sha256', WHSEC).update(`${stamp}.${payload}`).digest('hex')}` }, body: payload }), { env: env2, fetch: w.deps.fetch });
    await w.settle();
    return res;
  };
  return w;
}

/* ---------- what the page posts ---------- */

const design = (over = {}) => ({
  v: 1, t: 'name', d: 0, f: 'anton', sp: 0, al: 'center', m: 'cast', c: '#1B2A4A', c2: '#0072CE', fm: 'solid', o: [], sh: [0, 'hard', 'br', 'mid', 'medium', '#141414'],
  hu: '#F3F4F1', cap: 4, sx: 1, lk: 1, q: 1, fu: 'ship', in: 0, x: 'Second Wind', ...over,
});
const f2 = (n) => String(Math.round(n * 100) / 100);
// a shipped piece as the page sends it: its price, shipping and size are those of its own measured design
function piece(over) {
  const d = R.readDesign(design(over)), size = measurePiece(new Uint8Array(readFileSync(at('testing/vendor/lettering-fonts/' + d.font.file))), d);
  return { design: design(over), ...R.priceOf(d, size), size: `${f2(size.width)} x ${f2(size.height)} in`, capitals: f2(size.cap) + ' in' };
}
const NAME = piece({}), REG = piece({ t: 'reg', x: 'FL 1234 AB', o: [['medium', '#FFFFFF']], cap: 3 });
const money = (s) => Number(s.replace(/[$,]/g, '')) * 100;
const PRICE = money(NAME.price) + money(REG.price) - 2000, SHIP = Math.max(money(NAME.ship), money(REG.ship));
let serial = 0;
const body = (over = {}) => ({ action: 'order', id: `10000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`, name: 'Maria Lopez', email: 'maria@example.com', phone: '(321) 555-0100', zip: '', message: '', fulfill: 'ship', skipMeasure: false, checked: true, pieces: [NAME, REG], ...over });
const installed = (over = {}) => {
  const install = (p, price) => ({ ...p, design: { ...p.design, fu: 'install' }, price, ship: '' });
  return body({ fulfill: 'install', zip: '32127', checked: false, pieces: [install(NAME, '$235'), install(REG, '$100 to $150')], ...over });
};
const request = (over = {}) => body({ checked: false, pieces: [{ ...NAME, price: 'Custom quote' }], ...over });
const usd = P.usd;

// A paid shipped order, ready for what comes after.
async function paidOrder(options) {
  const w = await world(options);
  await w.send(body());
  w.pays();
  await w.returns([...w.sessions.values()][0]);
  return w;
}
const id = async (w, number = 1001) => (await w.row(number)).id;
const tokenOf = async (w, number = 1001) => (await w.row(number)).pay_token;

/* ---------- a shipped order is paid at once ---------- */

test('D1 a shipped order is measured, saved as waiting and answered with Stripe\'s page; nothing else happens', async () => {
  const w = await world();
  const res = await w.send(body());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [session] = w.open();
  assert.deepEqual(res.body, { number: 1001, kind: 'order', pay: session.url });
  const row = await w.row();
  assert.equal(row.waiting, true); assert.equal(row.work_until, 'infinity'); assert.equal(row.done_at, null);
  assert.equal(row.price_cents, PRICE); assert.equal(row.ship_cents, SHIP);
  assert.match(row.pay_token, /^[A-Za-z0-9_-]{43}$/); assert.ok(Date.now() - Date.parse(row.checked_at) < 60000);
  assert.deepEqual(w.mails, []); assert.equal(w.cards.size, 0); assert.deepEqual(await w.feet(), {});
  assert.ok(!w.events.includes('file'), 'no file is made');
  const [p] = await w.payments();
  assert.deepEqual([p.order_id, p.part, p.how, p.mode, p.amount, p.shipping, p.state, p.session_id], [row.id, 'full', 'stripe', 'live', PRICE, SHIP, 'open', session.id]);
});

test('D the session: card only, one line a piece with the same-order saving off, shipping, a US address and tax', async () => {
  const w = await world();
  await w.send(body());
  const [call] = w.created(), row = await w.row(), [p] = await w.payments(), f = call.form;
  assert.equal(call.key, LIVE); assert.equal(call.version, '2026-06-24.dahlia'); assert.equal(call.idem, 'lettering-session-' + p.id);
  assert.equal(f.mode, 'payment'); assert.equal(f['payment_method_types[0]'], 'card'); assert.ok(!('payment_method_types[1]' in f));
  assert.equal(f['line_items[0][price_data][product_data][name]'], `Boat name: Second Wind, ${NAME.size}`);
  assert.equal(f['line_items[1][price_data][product_data][name]'], `Registration number: FL 1234 AB, ${REG.size}, both sides`);
  assert.equal(Number(f['line_items[0][price_data][unit_amount]']), money(NAME.price));
  assert.equal(Number(f['line_items[1][price_data][unit_amount]']), money(REG.price) - 2000);
  for (const i of [0, 1]) {
    assert.equal(f[`line_items[${i}][price_data][currency]`], 'usd'); assert.equal(f[`line_items[${i}][price_data][tax_behavior]`], 'exclusive');
    assert.equal(f[`line_items[${i}][price_data][product_data][tax_code]`], 'txcd_99999999');
  }
  assert.equal(f['automatic_tax[enabled]'], 'true');
  assert.equal(Number(f['shipping_options[0][shipping_rate_data][fixed_amount][amount]']), SHIP);
  assert.equal(f['shipping_options[0][shipping_rate_data][tax_code]'], 'txcd_92010001'); assert.equal(f['shipping_options[0][shipping_rate_data][tax_behavior]'], 'exclusive');
  assert.equal(f['shipping_address_collection[allowed_countries][0]'], 'US'); assert.equal(f.customer_email, 'maria@example.com'); assert.ok(!('customer' in f));
  assert.deepEqual([f['metadata[kind]'], f['metadata[order_id]'], f['metadata[payment_id]']], ['lettering', row.id, p.id]);
  assert.deepEqual([f['payment_intent_data[metadata][kind]'], f['payment_intent_data[metadata][order_id]'], f['payment_intent_data[metadata][payment_id]']], ['lettering', row.id, p.id]);
  assert.equal(f['payment_intent_data[description]'], 'Lettering order L-1001'); assert.equal(f['payment_intent_data[receipt_email]'], 'maria@example.com');
  assert.equal(f['custom_text[submit][message]'], 'Full refund until we cut your vinyl. After that, no refunds unless the mistake is ours.');
  assert.equal(f.success_url, 'https://chemcalc.co/lettering-pay.html?paid={CHECKOUT_SESSION_ID}');
  assert.equal(f.cancel_url, 'https://chemcalc.co/lettering-pay.html#t=' + row.pay_token);
  assert.ok(!Object.keys(f).some((k) => k.startsWith('customer_update') || k.startsWith('expires')));
});

// the lines under "Needs a look:" in the shop's email
const lookOf = (w) => (w.shopMail()[0].text.split('\nNeeds a look:\n')[1] ?? '').split('\n\n')[0].split('\n').filter(Boolean);
const sizeOf = (d) => measurePiece(new Uint8Array(readFileSync(at('testing/vendor/lettering-fonts/' + R.readDesign(d).font.file))), R.readDesign(d));
const fileLine = (n, p, size) => { const s = sizeOf(p.design); return `Piece ${n}: the file is ${s.width.toFixed(2)} x ${s.height.toFixed(2)} in, the order says ${size}.`; };

// an order with the tick that does not fit: saved as an ordinary order, thanked at once, and the shop alone is told why
async function ordinary(w, res, label) {
  assert.deepEqual([res.status, res.body], [200, { number: 1001, kind: 'order' }], label);
  const row = await w.row();
  assert.deepEqual([row.waiting, row.pay_token, row.price_cents, row.ship_cents], [false, null, null, null], label);
  assert.ok(Date.now() - Date.parse(row.checked_at) < 60000, label);
  assert.equal(w.stripe.length, 0, label); assert.deepEqual(await w.payments(), [], label);
  assert.equal(w.customerMail().length, 1, label); assert.equal(w.shopMail().length, 1, label); assert.equal(w.cards.size, 1, label);
  const thanks = w.customerMail()[0].text;
  assert.ok(thanks.includes('Nothing to pay until then.') && !/Needs a look|price list|font file|the file is/.test(thanks), label + ': ' + thanks);
}

test('F2 a price, shipping or size that does not fit is never refused: an ordinary order, and the card and the shop say why', async () => {
  const dollars = money(NAME.price) / 100, other = NAME.ship === '$15' ? '$25' : '$15';
  const cases = [
    [{ price: '$' + (dollars + 40) }, [`Piece 1: the page showed $${dollars + 40}, the price list gives ${NAME.price}.`]],
    [{ price: '$1' }, [`Piece 1: the page showed $1, the price list gives ${NAME.price}.`]],
    [{ ship: other }, [`Piece 1: the page showed ${other} shipping, the price list gives ${NAME.ship}.`]],
    [{ size: '12 x 2 in' }, [/^Piece 1: the page showed 12 x 2 in, the font file gives [\d.]+ x [\d.]+ in\.$/]],
    [{ capitals: '3 in' }, [/^Piece 1: the page showed 3 in capital letters, the font file gives 4 in\.$/]],
    [{ design: { ...NAME.design, q: 3 } }, [/^Piece 1: the page showed \$\d+, the price list gives \$\d+\.$/]],
  ];
  for (const [change, want] of cases) {
    const w = await world(), label = JSON.stringify(change).slice(0, 80);
    const res = await w.send(body({ pieces: [{ ...NAME, ...change }, REG] }));
    await ordinary(w, res, label);
    // a changed size is not the size of the piece's file either, so both lines are expected
    const lines = want.concat(change.size ? [fileLine(1, NAME, change.size)] : []), got = lookOf(w);
    assert.equal(got.length, lines.length, label + ' ' + JSON.stringify(got));
    lines.forEach((line, i) => (line instanceof RegExp ? assert.match(got[i], line, label) : assert.equal(got[i], line, label)));
    assert.ok(w.card().desc.includes('\nNeeds a look:\n' + got[0] + '\n'), label + ': ' + w.card().desc);
    assert.ok(w.shopMail()[0].html.includes('Needs a look'), label);
  }
});

test('F2 designs that cannot be measured make an ordinary order too, and the same order sent again is answered by what is saved', async () => {
  let w = await world({ measure: true });
  const order = body();
  await ordinary(w, await w.send(order), 'not measured');
  assert.deepEqual(lookOf(w), ['Prices not checked: the designs could not be measured.']);
  assert.ok(w.card().desc.includes('\nNeeds a look:\nPrices not checked'));
  w.faults.measure = false;
  assert.deepEqual((await w.send(order)).body, { number: 1001, kind: 'order' });
  assert.equal((await w.row()).waiting, false); assert.equal(w.stripe.length, 0); assert.equal(w.customerMail().length, 1);

  // an order that waits keeps waiting when the retry cannot measure it: it gets the payment page, not "nothing to pay"
  w = await world();
  const waiting = body();
  const first = (await w.send(waiting)).body;
  w.faults.measure = true;
  assert.deepEqual((await w.send(waiting)).body, first);
  assert.equal((await w.row()).waiting, true); assert.equal(w.mails.length, 0); assert.equal(await w.count(), 1);
  assert.equal(P.MEASURE_WAIT_MS, 10000);
  assert.ok(!ANSWERS.some((a) => a.action === 'order' && a.status === 409), 'no order was answered 409');
});

test('F3 a file that is not the size of the order is still attached, and the card, once, and the shop are told, installed jobs too', async () => {
  const w = await world();
  const order = installed();
  order.pieces[0] = { ...order.pieces[0], size: '28.86 x 13.52 in' };
  await w.send(order);
  const line = fileLine(1, order.pieces[0], '28.86 x 13.52 in');
  assert.deepEqual(lookOf(w), [line]);
  assert.equal(w.card().files.length, 2);
  await w.owner({ action: 'move', order: await id(w), list: L.approved });
  assert.deepEqual(w.card().comments.filter((c) => c.includes('the file is')), [line]);

  const right = await world();
  await right.send(installed());
  assert.ok(!right.shopMail()[0].text.includes('Needs a look'));
  assert.ok(!right.card().comments.some((c) => c.includes('the file is')));
});

test('F4 a price changed before the payment is the one the thank-you, the shop\'s email and the card say', async () => {
  let w = await world();
  await w.send(body());
  await w.owner({ action: 'price', order: await id(w), price: 150, shipping: 0 });
  await w.send({ action: 'pay', token: await tokenOf(w) });
  await w.returns(w.pays());
  for (const [label, text] of [['thank-you', w.customerMail()[0].text], ['shop', w.shopMail()[0].text], ['card', w.card().desc]]) {
    assert.ok(text.includes('Final price: $150.00 before tax'), label + ': ' + text);
    assert.ok(!/(^|\n)Total: |Shipping and handling:|Same order:/.test(text), label + ': ' + text);
  }
  assert.ok(w.customerMail()[0].text.includes('Paid: $159.75, tax included.'));

  // a card made before the price has its total line replaced, and only that
  w = await world();
  await w.send(request());
  const before = w.card().desc, order = await id(w);
  assert.ok(before.includes('\nTotal: '));
  await w.owner({ action: 'price', order, price: 500, shipping: 0 });
  await w.owner({ action: 'link', order, part: 'all' });
  await w.send({ action: 'pay', token: await tokenOf(w) });
  await w.returns(w.pays());
  const was = before.split('\n'), now = w.card().desc.split('\n');
  assert.equal(now.length, was.length);
  const changed = now.filter((l, i) => l !== was[i]);
  assert.ok(changed.includes('Final price: $500.00 before tax') && changed.every((l) => l.startsWith('Final price: ') || l.startsWith('Location: ')), JSON.stringify(changed));

  // a price nobody changed reads as it always did
  w = await paidOrder();
  for (const text of [w.customerMail()[0].text, w.shopMail()[0].text, w.card().desc]) assert.ok(text.includes(`Total: $${((PRICE + SHIP) / 100).toLocaleString('en-US')} before tax`) && !text.includes('Final price'), text);
});

test('F5 the tax is what the total holds above the amount and the shipping, whether Stripe\'s tax figure counts the shipping\'s or not', async () => {
  for (const counted of [true, false]) {
    const w = await world();
    await w.send(body());
    const session = w.pays(), tax = session.total_details.amount_tax, freight = Math.round(session.shipping_cost.amount_subtotal * 0.065);
    assert.ok(freight > 0);
    session.shipping_cost.amount_tax = freight;
    if (!counted) session.total_details = { amount_tax: tax - freight };
    await w.returns(session);
    const [p] = await w.payments();
    assert.deepEqual([p.state, p.problem, p.tax, p.total], ['paid', null, tax, session.amount_total], `counted ${counted}`);
  }
  for (const [label, change] of [
    ['a tax figure that is neither', (s) => { s.total_details.amount_tax += 1; }],
    ['a total below amount and shipping', (s) => { s.total_details.amount_tax = -100; s.amount_total = s.amount_subtotal + s.shipping_cost.amount_subtotal - 100; }],
  ]) {
    const w = await world();
    await w.send(body());
    const session = w.pays();
    session.shipping_cost.amount_tax = 98;
    change(session);
    await w.returns(session);
    const [p] = await w.payments();
    assert.equal(p.state, 'check', label); assert.match(p.problem, /the total is/, label);
    assert.ok(p.tax >= 0, label);
  }
});

test('K8 without the tick a shipped order goes on as before: thank-you, files, vinyl, card and email at once, no payment', async () => {
  const w = await world();
  const res = await w.send(body({ checked: undefined }));
  assert.deepEqual(res.body, { number: 1001, kind: 'order' });
  assert.equal(w.customerMail().length, 1); assert.ok(w.customerMail()[0].text.includes('Nothing to pay until then.'));
  assert.equal(w.shopMail().length, 1); assert.equal(w.cards.size, 1); assert.equal(w.stripe.length, 0); assert.ok(!w.events.includes('measure'));
  assert.equal((await w.row()).waiting, false);
  assert.equal((await w.send(body({ checked: 'yes' }))).status, 400);
});

/* ---------- only Stripe's answer counts ---------- */

test('K1 a forged, unpaid or unknown "paid" call changes nothing', async () => {
  const w = await world();
  await w.send(body());
  const before = JSON.stringify([await w.row(), await w.payments()]);
  for (const session of ['cs_live_nothinghere00', 'x', '', null, 'cs_live_' + 'a'.repeat(300), "cs_1' or 1=1"]) assert.equal((await w.send({ action: 'paid', session })).status, 404);
  const [real] = w.open();
  const res = await w.returns(real);
  assert.equal(res.status, 200); assert.equal(res.body.paid, false); assert.equal(res.body.checking, false);
  assert.equal((await w.webhook(real)).status, 200);
  assert.equal(JSON.stringify([await w.row(), await w.payments()]), before);
  assert.equal(w.mails.length, 0); assert.equal(w.cards.size, 0);
});

test('K1 a session of another order, a wrong amount or shipping or another currency is marked "check" and nothing else runs', async () => {
  const wrong = [
    [(s) => { s.metadata.order_id = '00000000-0000-4000-8000-000000000999'; }, 'it names another order or payment'],
    [(s) => { s.metadata.payment_id = 'x'; }, 'it names another order or payment'],
    [(s) => { s.amount_subtotal -= 100; s.amount_total -= 100; }, 'the amount is '],
    [(s) => { s.shipping_cost.amount_subtotal = 0; }, 'the shipping is $0.00'],
    [(s) => { s.currency = 'cad'; }, 'the currency is cad'],
    [(s) => { s.livemode = false; }, 'test and live are mixed'],
    [(s) => { s.amount_total += 5; }, 'the total is '],
  ];
  for (const [spoil, said] of wrong) {
    const w = await world();
    await w.send(body());
    const session = w.pays();
    spoil(session);
    const res = await w.returns(session);
    assert.equal(res.body.paid, false, said); assert.equal(res.body.checking, true);
    const [p] = await w.payments(), row = await w.row();
    assert.equal(p.state, 'check'); assert.ok(p.problem.includes(said), p.problem);
    assert.equal(row.waiting, true); assert.equal(w.cards.size, 0); assert.equal(w.customerMail().length, 0); assert.deepEqual(await w.feet(), {});
    const [mail] = w.shopMail();
    assert.equal(w.shopMail().length, 1); assert.ok(mail.subject.startsWith('L-1001 payment to check: $'), mail.subject); assert.ok(mail.text.includes(said));
    // no second payment page while it is being checked
    const again = await w.send({ action: 'pay', token: row.pay_token });
    assert.equal(again.status, 409); assert.match(again.body.error, /being checked/);
    const info = (await w.send({ action: 'pay_info', token: row.pay_token })).body;
    assert.equal(info.checking, true); assert.equal(info.due, null);
    assert.equal(w.created().length, 1);
  }
});

/* ---------- paid ---------- */

test('D5 the first payment runs the steps: thank-you, files, vinyl, card and the shop email, with what was paid', async () => {
  const w = await world();
  await w.send(body());
  const session = w.pays();
  const res = await w.returns(session);
  const tax = session.total_details.amount_tax, total = session.amount_total;
  assert.deepEqual(res.body, { number: 1001, fulfill: 'ship', test: false, part: 'full', paid: true, checking: false, amount: usd(PRICE + SHIP), tax: usd(tax), total: usd(total) });
  const row = await w.row(), [p] = await w.payments();
  assert.deepEqual([p.state, p.tax, p.total, p.payment_intent], ['paid', tax, total, session.payment_intent]);
  assert.equal(row.waiting, false); assert.equal(row.work_until, null); assert.ok(row.done_at); assert.ok(row.vinyl_taken_at);
  assert.deepEqual(row.ship_to, { name: 'Maria Q Lopez', line1: '12 Harbor Way', line2: '', city: 'Edgewater', state: 'FL', postal_code: '32132' });
  const [thanks] = w.customerMail(), [shop] = w.shopMail();
  assert.equal(w.mails.length, 2);
  assert.ok(thanks.text.includes(`Paid: ${usd(total)}, tax included.`), thanks.text);
  assert.ok(thanks.text.includes('What happens next:\n\n1. We check your design before we cut. If something looks off, we contact you first.\n2. We cut it, prepare it and ship it with application steps.'), thanks.text);
  assert.ok(!/confirm the price|Nothing to pay/.test(thanks.text + thanks.html));
  assert.ok(shop.text.includes(`Paid ${usd(total)} (tax ${usd(tax)})`), shop.text);
  assert.ok(shop.text.includes('Ship to:\nMaria Q Lopez\n12 Harbor Way\nEdgewater, FL 32132'), shop.text);
  assert.ok(!shop.subject.includes('TEST'));
  const card = w.card();
  assert.ok(card.desc.includes('VESSEL / SITE\nLocation: Maria Q Lopez, ` 12 Harbor Way `, Edgewater, FL 32132\n'), card.desc);
  assert.match(card.desc, /Spelling and sizes confirmed by the customer on .+\n- Boat name: Second Wind, /);
  assert.equal(card.files.length, 2);
  const said = card.comments.filter((c) => c.startsWith('Payment '));
  assert.equal(said.length, 1, card.comments.join('\n')); assert.ok(said[0].includes(`${usd(total)} paid by card`) && said[0].includes(`Tax ${usd(tax)} included.`), said[0]);
  assert.equal(card.idList, L.approved);
});

test('K2 the return page, the webhook and sync at the same moment: one of each', async () => {
  const w = await world();
  await w.send(body());
  const session = w.pays();
  await Promise.all([
    w.call({ action: 'paid', session: session.id }), w.webhook(session), w.call({ action: 'sync' }, { token: 'owner-token' }),
    w.call({ action: 'paid', session: session.id }), w.webhook(session), w.call({ action: 'pay', token: await tokenOf(w) }),
  ]);
  await w.settle();
  assert.equal(w.customerMail().length, 1, 'one thank-you'); assert.equal(w.shopMail().length, 1, 'one shop email'); assert.equal(w.cards.size, 1, 'one card');
  assert.equal((await db_changes()), 2, 'one vinyl subtraction, of the two colors');
  assert.equal(w.card().comments.filter((c) => c.startsWith('Payment ')).length, 1);
  assert.deepEqual((await w.payments()).map((p) => p.state), ['paid']); assert.equal(w.open().length, 0);
});
const db_changes = async () => (await DB.query("select count(*)::int n from public.lettering_stock_changes where kind = 'order'")).rows[0].n;

test('E the webhook answers Stripe 200 for 200 or 404 and 500 otherwise, and leaves every other event alone', async () => {
  const w = await world();
  await w.send(body());
  const session = w.pays();
  assert.equal((await w.webhook(session)).status, 200);
  assert.equal((await w.payments())[0].state, 'paid'); assert.equal(w.customerMail().length, 1, 'found by Stripe\'s message alone');
  assert.equal((await w.webhook({ id: 'cs_live_unknown000000', metadata: { kind: 'lettering' } })).status, 200, '404 from the order function');
  w.faults.stripe = () => 'silent';
  await w.send(body({ email: 'b@example.com' }));
  delete w.faults.stripe;
  await w.send({ action: 'pay', token: await tokenOf(w, 1002) });
  const second = w.pays();
  w.faults.stripe = (method) => (method === 'GET' ? 500 : 0);
  assert.equal((await w.webhook(second)).status, 500, 'Stripe sends it again');
  delete w.faults.stripe;
  assert.equal((await w.webhook(second)).status, 200);
  const posted = w.events.length;
  for (const object of [{ mode: 'subscription', metadata: { kind: 'lettering' }, id: 'cs_1' }, { mode: 'payment', metadata: {}, id: 'cs_1' }, { mode: 'payment', id: 'cs_1' }]) {
    assert.equal((await w.webhook(null, { object })).status, 200);
  }
  assert.equal((await w.webhook(second, { type: 'checkout.session.expired' })).status, 200);
  assert.equal(w.events.length, posted, 'nothing is asked for any of them');
});

/* ---------- which key ---------- */

test('K4 a testing order uses the test key and says TEST PAYMENT; a live one never does', async () => {
  const w = await world();
  const res = await w.send(body(), { origin: 'https://testing.chemcalc.co' });
  assert.ok(res.body.pay.includes('cs_test_'));
  const session = w.pays();
  await w.returns(session);
  await w.send(body({ email: 'b@example.com' }), { origin: 'https://www.chemcalc.co' });
  const keys = w.stripe.map((c) => (c.key === TEST ? 'test' : c.key === LIVE ? 'live' : 'other'));
  assert.deepEqual(keys, ['test', 'test', 'live']);
  assert.ok(w.created()[0].form.success_url.startsWith('https://testing.chemcalc.co/lettering-pay.html?paid='));
  const [shop] = w.shopMail();
  assert.ok(shop.subject.startsWith('TEST PAYMENT '), shop.subject);
  assert.ok(w.card().comments.some((c) => c.startsWith('TEST PAYMENT ')), w.card().comments.join('\n'));
  assert.equal((await w.send({ action: 'pay_info', token: await tokenOf(w) })).body.test, true);
});

test('K4 a key with the wrong beginning, or none, opens no payment', async () => {
  for (const env of [{ ...ENV, STRIPE_SECRET_KEY: TEST, STRIPE_TEST_SECRET_KEY: LIVE }, { ...ENV, STRIPE_SECRET_KEY: '', STRIPE_TEST_SECRET_KEY: undefined }, { ...ENV, STRIPE_SECRET_KEY: 'pk_live_abc', STRIPE_TEST_SECRET_KEY: 'whsec_test_abc' }]) {
    for (const origin of ['https://chemcalc.co', 'https://testing.chemcalc.co']) {
      const w = await world({ env });
      const res = await w.send(body(), { origin });
      assert.equal(res.status, 200); assert.equal(res.body.pay, null); assert.equal(res.body.token, await tokenOf(w));
      assert.equal((await w.send({ action: 'pay', token: res.body.token })).status, 503);
      assert.equal(w.stripe.length, 0); assert.deepEqual(await w.payments(), []); assert.equal(w.mails.length, 0);
    }
  }
});

/* ---------- never two open sessions ---------- */

test('K5 two presses of Pay, a changed price and a cancelled order: never two open sessions', async () => {
  const w = await world();
  await w.send(body());
  const token = await tokenOf(w), first = w.open()[0];
  const [a, b] = await Promise.all([w.send({ action: 'pay', token }), w.send({ action: 'pay', token })]);
  assert.equal(a.body.pay, first.url); assert.equal(b.body.pay, first.url); assert.equal(w.sessions.size, 1);
  assert.equal((await w.owner({ action: 'price', order: await id(w), price: PRICE / 100 + 10, shipping: SHIP / 100 })).status, 200);
  assert.equal(first.status, 'expired'); assert.equal(w.open().length, 0);
  const [c, d] = await Promise.all([w.send({ action: 'pay', token }), w.send({ action: 'pay', token })]);
  assert.equal(c.body.pay, d.body.pay); assert.equal(w.open().length, 1); assert.equal(w.open()[0].amount_subtotal, PRICE + 1000);
  assert.equal((await w.payments()).filter((p) => p.state === 'open').length, 1);
  assert.equal((await w.owner({ action: 'cancel', order: await id(w) })).status, 200);
  assert.equal(w.open().length, 0); assert.deepEqual((await w.payments()).map((p) => p.state), ['expired', 'expired']);
  const after = await w.send({ action: 'pay', token });
  assert.equal(after.status, 409); assert.equal(after.body.error, 'This order was cancelled.');
  assert.equal(w.open().length, 0); assert.equal(w.mails.length, 0); assert.equal(w.cards.size, 0);
});

test('K5 and the same order sent again answers with the same page, or says it is paid', async () => {
  const w = await world();
  const order = body();
  const first = await w.send(order), second = await w.send(order);
  assert.equal(second.body.pay, first.body.pay); assert.equal(await w.count(), 1); assert.equal(w.sessions.size, 1);
  w.pays();
  await w.returns([...w.sessions.values()][0]);
  assert.deepEqual((await w.send(order)).body, { number: 1001, kind: 'order', paid: true });
  assert.equal(w.sessions.size, 1); assert.equal(w.customerMail().length, 1);
});

/* ---------- half down ---------- */

test('K3 $500.00 has no deposit; $500.01 has $250.01 down, then $250.00', async () => {
  let w = await world();
  await w.send(installed());
  let order = await id(w);
  assert.equal((await w.owner({ action: 'link', order, part: 'half' })).status, 409, 'no price yet');
  await w.owner({ action: 'price', order, price: 500, shipping: 0 });
  const refused = await w.owner({ action: 'link', order, part: 'half' });
  assert.equal(refused.status, 409); assert.equal(refused.body.error, 'Half down is for installed jobs over $500 with nothing paid yet.');
  await w.owner({ action: 'price', order, price: 500.01, shipping: 0 });
  assert.deepEqual((await w.owner({ action: 'link', order, part: 'half' })).body, { ok: true });
  const token = await tokenOf(w);
  assert.deepEqual((await w.send({ action: 'pay_info', token })).body.due, { part: 'deposit', now: '$250.01' });
  await w.send({ action: 'pay', token });
  assert.equal(w.created()[0].form['line_items[0][price_data][product_data][name]'], 'Lettering L-1001, half down (half of $500.01)');
  assert.equal(w.created()[0].form['line_items[0][price_data][unit_amount]'], '25001');
  await w.returns(w.pays());
  assert.equal((await w.owner({ action: 'link', order, part: 'half' })).status, 409);
  assert.equal((await w.owner({ action: 'link', order, part: 'all' })).status, 409);
  assert.equal((await w.send({ action: 'pay_info', token })).body.due, null, 'the rest is not asked for yet');
  await w.owner({ action: 'link', order, part: 'rest' });
  assert.deepEqual((await w.send({ action: 'pay_info', token })).body.due, { part: 'balance', now: '$250.00' });
  await w.send({ action: 'pay', token });
  assert.equal(w.created()[1].form['line_items[0][price_data][product_data][name]'], 'Lettering L-1001, the rest');
  await w.returns(w.pays());
  const paid = await w.payments();
  assert.deepEqual(paid.map((p) => [p.part, p.amount, p.state]), [['deposit', 25001, 'paid'], ['balance', 25000, 'paid']]);
  assert.equal((await w.owner({ action: 'link', order, part: 'rest' })).body.error, 'Nothing is left to pay.');
  const notices = w.shopMail().filter((m) => / paid: /.test(m.subject));
  assert.deepEqual(notices.map((m) => m.subject), [`L-1001 paid: half down, ${usd(paid[0].total)}`, `L-1001 paid: the rest, ${usd(paid[1].total)}`]);
  assert.ok(notices[0].text.includes('Left to pay: $250.00 before tax.') && notices[1].text.includes('Nothing is left to pay.'));
  assert.ok(notices[0].text.includes(w.card().shortUrl));
  assert.equal(w.card().comments.filter((c) => c.startsWith('Payment ')).length, 2);

  w = await world();
  await w.send(installed());
  order = await id(w);
  await w.owner({ action: 'price', order, price: 500, shipping: 0 });
  await w.owner({ action: 'link', order, part: 'all' });
  assert.equal((await w.send({ action: 'pay_info', token: await tokenOf(w) })).body.due.now, '$500.00');
});

test('I1 the payment link email: subject, words, link, refund line and signature', async () => {
  const w = await world();
  await w.send(installed({ name: 'Pat Smith' }));
  const order = await id(w);
  await w.owner({ action: 'price', order, price: 570, shipping: 0 });
  await w.owner({ action: 'link', order, part: 'half' });
  const mail = w.customerMail().at(-1), url = 'https://chemcalc.co/lettering-pay.html#t=' + await tokenOf(w);
  assert.equal(mail.subject, 'Payment for your lettering, L-1001'); assert.equal(mail.reply_to, H.SHOP_TO); assert.equal(mail.from, H.THANKS_FROM);
  assert.equal(mail.text, ['Hello Pat.', 'Your lettering job is ready to book. The price is $570.00 before tax. Half down books it: $285.00 plus tax. You can pay here:', url,
    "The rest is due when it's installed.", 'Full refund until we cut your vinyl. After that, no refunds unless the mistake is ours.', 'If you see something wrong, reply to this email.',
    'Thank you for your time.', 'Leo\nThink & Engage, LLC\nhttps://chemcalc.co'].join('\n\n'));
  assert.ok(mail.html.includes(`href="${url}"`));
  assert.ok((await w.row()).linked_at); assert.equal((await w.row()).link_count, 1);
  await w.owner({ action: 'link', order, part: 'all' });
  assert.ok(w.customerMail().at(-1).text.includes('The price is $570.00 plus tax. You can pay here:'));
  await w.owner({ action: 'link', order, part: 'all' });
  assert.equal((await w.row()).link_count, 3, 'each send is a new email');
  w.faults.mail = 422;
  const failed = await w.owner({ action: 'link', order, part: 'all' });
  assert.equal(failed.body.ok, false); assert.match(failed.body.error, /not emailed/); assert.equal((await w.row()).link_count, 3);
});

test('D7 a new price takes back what the last link asked for, until a link is sent again', async () => {
  const w = await world();
  await w.send(installed());
  const order = await id(w);
  await w.owner({ action: 'price', order, price: 600, shipping: 0 });
  await w.owner({ action: 'link', order, part: 'half' });
  await w.send({ action: 'pay', token: await tokenOf(w) });
  await w.owner({ action: 'price', order, price: 650, shipping: 0 });
  assert.equal(w.open().length, 0);
  const row = await w.row();
  assert.deepEqual([row.due_part, row.linked_at, row.link_count], [null, null, 1]);
  assert.equal((await w.send({ action: 'pay_info', token: row.pay_token })).body.due, null);
  assert.deepEqual((await w.send({ action: 'pay', token: row.pay_token })).body, { nothing: true });
  await w.owner({ action: 'link', order, part: 'half' });
  assert.ok(w.customerMail().at(-1).text.includes('$325.00 plus tax'));
});

test('K6 an installed job is taxed at the boat\'s ZIP, and nothing lets a billing address replace it', async () => {
  const w = await world();
  await w.send(installed({ zip: '32922' }));
  const order = await id(w);
  await w.owner({ action: 'price', order, price: 300, shipping: 0 });
  await w.owner({ action: 'link', order, part: 'all' });
  await w.send({ action: 'pay', token: await tokenOf(w) });
  const customer = w.stripe.find((c) => c.path === '/customers'), [session] = w.created();
  assert.equal(customer.form['shipping[address][country]'], 'US'); assert.equal(customer.form['shipping[address][postal_code]'], '32922'); assert.equal(customer.form['shipping[name]'], 'Maria Lopez');
  assert.ok(!Object.keys(customer.form).some((k) => k.startsWith('address')));
  assert.equal(session.form.customer, [...w.customers.keys()][0]);
  for (const k of ['customer_email', 'customer_update[address]', 'customer_update[shipping]', 'customer_update[name]', 'billing_address_collection', 'shipping_address_collection[allowed_countries][0]']) assert.ok(!(k in session.form), k);
  assert.ok(!Object.keys(session.form).some((k) => k.startsWith('shipping_options')));
  assert.equal(session.form['automatic_tax[enabled]'], 'true');
  assert.equal(session.form['line_items[0][price_data][product_data][name]'], 'Lettering L-1001');
});

test('A4 a paid price request is accepted: the vinyl comes off and the card goes to the list for placed orders', async () => {
  const w = await world();
  await w.send(request());
  assert.equal(w.card().idList, L.estimate); assert.deepEqual(await w.feet(), {});
  const order = await id(w);
  await w.owner({ action: 'price', order, price: 220, shipping: 15 });
  await w.owner({ action: 'link', order, part: 'all' });
  assert.equal(w.card().idList, L.sent, 'the list for sent estimates');
  assert.ok(w.customerMail().at(-1).text.includes('The price is $235.00 plus tax. That includes shipping and handling.'));
  assert.ok(!(await w.row()).accepted_at);
  await w.send({ action: 'pay', token: await tokenOf(w) });
  w.card().desc = w.card().desc.replace('Phone: ', 'Phone: (call first) ');
  await w.returns(w.pays());
  const row = await w.row();
  assert.ok(row.accepted_at); assert.ok(row.vinyl_taken_at); assert.equal(w.card().idList, L.approved);
  assert.equal(await db_changes(), 1);
  assert.ok(w.card().desc.includes('Phone: (call first) '), 'the rest of the card is as it was');
  assert.ok(w.card().desc.includes('\nLocation: Maria Q Lopez, ` 12 Harbor Way `, Edgewater, FL 32132\n'), w.card().desc);
  assert.ok(w.card().comments.some((c) => c.startsWith('Accepted')) && w.card().comments.some((c) => c.startsWith('Payment ')), w.card().comments.join('\n'));
  const notice = w.shopMail().at(-1);
  assert.ok(notice.subject.startsWith('L-1001 paid: in full, $') && notice.text.includes('Ship to: Maria Q Lopez, 12 Harbor Way, Edgewater, FL 32132'), notice.text);
});

/* ---------- payments that must be looked at ---------- */

test('D6 a payment for a cancelled order, or a second one for the same part, is saved, marked "check" and said to the shop', async () => {
  let w = await world();
  await w.send(body());
  const session = [...w.sessions.values()][0];
  w.faults.stripe = () => 'silent';
  const cancelled = await w.owner({ action: 'cancel', order: await id(w) });
  delete w.faults.stripe;
  assert.equal(cancelled.status, 200); assert.match(cancelled.body.error, /could not be closed/);
  await w.returns(w.pays(session));
  assert.deepEqual((await w.payments()).map((p) => [p.state, p.problem]), [['check', 'the order is cancelled']]);
  assert.equal(w.customerMail().length, 0); assert.equal(w.cards.size, 0);
  assert.equal(w.shopMail().length, 1); assert.ok(w.shopMail()[0].text.includes('refund it in Stripe'));

  w = await world();
  await w.send(installed());
  const order = await id(w);
  await w.owner({ action: 'price', order, price: 600, shipping: 0 });
  await w.owner({ action: 'link', order, part: 'half' });
  await w.send({ action: 'pay', token: await tokenOf(w) });
  const deposit = w.pays();
  await w.returns(deposit);
  // a second session for the same part, as one left over from before would be
  const extra = await DB.query("insert into public.lettering_payments (order_id, part, how, mode, amount, state, session_id) values ($1, 'deposit', 'stripe', 'live', 30000, 'open', 'cs_live_leftover0001') returning id", [order]);
  w.sessions.set('cs_live_leftover0001', { ...deposit, id: 'cs_live_leftover0001', metadata: { kind: 'lettering', order_id: order, payment_id: extra.rows[0].id }, payment_intent: 'pi_second' });
  await w.returns(w.sessions.get('cs_live_leftover0001'));
  assert.deepEqual((await w.payments()).map((p) => [p.state, p.problem]), [['paid', null], ['check', 'this part was already paid']]);
});

/* ---------- payments made another way ---------- */

test('D7 a payment made another way: kept, told and on the card; a waiting order starts only when it is all paid', async () => {
  const w = await world();
  await w.send(body());
  const order = await id(w), first = w.open()[0];
  assert.equal((await w.owner({ action: 'record', order, amount: (PRICE + SHIP) / 100 + 1, how: 'cash' })).status, 409);
  for (const bad of [{ amount: 0, how: 'cash' }, { amount: 5.001, how: 'cash' }, { amount: '5', how: 'cash' }, { amount: 5, how: 'stripe' }, { amount: 5, how: 'gold' }]) {
    assert.equal((await w.owner({ action: 'record', order, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual((await w.owner({ action: 'record', order, amount: 50, how: 'zelle' })).body, { ok: true });
  assert.equal(first.status, 'expired');
  assert.equal((await w.row()).waiting, true); assert.equal(w.customerMail().length, 0); assert.equal(w.cards.size, 0);
  assert.equal(w.shopMail().length, 1);
  const info = (await w.send({ action: 'pay_info', token: await tokenOf(w) })).body;
  assert.equal(info.paid, '$50.00'); assert.equal(info.left, usd(PRICE + SHIP - 5000));
  await w.owner({ action: 'record', order, amount: (PRICE + SHIP - 5000) / 100, how: 'cash' });
  assert.equal((await w.row()).waiting, false); assert.equal(w.customerMail().length, 1); assert.equal(w.cards.size, 1);
  assert.ok(w.customerMail()[0].text.includes(`Paid: ${usd(PRICE + SHIP)}.`));
  assert.deepEqual((await w.payments()).map((p) => [p.how, p.part, p.state]), [['stripe', 'full', 'expired'], ['zelle', 'other', 'paid'], ['cash', 'balance', 'paid']]);
  assert.equal(w.card().comments.filter((c) => c.startsWith('Payment ')).length, 2);
});

test('C6 an order that waits is left alone: owner actions that send or move are refused, and it is never picked up', async () => {
  const w = await world();
  await w.send(body());
  const order = await id(w);
  for (const extra of [{ action: 'retry' }, { action: 'remake' }, { action: 'resend', what: 'thanks' }, { action: 'move', list: L.approved }, { action: 'accept' }]) {
    const res = await w.owner({ ...extra, order });
    assert.equal(res.status, 409, extra.action); assert.equal(res.body.error, 'This order is not paid yet.');
  }
  await w.owner({ action: 'sync' });
  await w.send({ action: 'order', ...body({ email: 'x@example.com', checked: false }) });
  assert.equal(w.customerMail().length, 1, 'only the other order'); assert.equal(w.cards.size, 1);
  assert.equal((await w.row()).work_until, 'infinity');
});

test('C6 waiting orders have their own limits and do not use up the others; a payment is taken whatever the limits say', async () => {
  const w = await world();
  for (let i = 0; i < 8; i++) assert.equal((await w.send(body(), { ip: '198.51.100.1' })).status, 200, 'waiting order ' + i);
  assert.equal((await w.send(body(), { ip: '198.51.100.2' })).status, 429, '8 for one address');
  for (let i = 0; i < 3; i++) assert.equal((await w.send(body({ checked: false }))).status, 200, 'today\'s limits are untouched');
  assert.equal((await w.send(body({ checked: false }))).status, 429);
  await w.returns(w.pays([...w.sessions.values()][0]));
  assert.equal((await w.payments()).filter((p) => p.state === 'paid').length, 1); assert.ok(!(await w.row()).waiting);
});

/* ---------- Stripe down ---------- */

test('K7 Stripe down at each step: the order is kept, the customer can try again, and nothing says paid', async () => {
  const down = [(m, p) => (p === '/customers' ? 'silent' : 0), (m, p) => (p === '/customers' ? 500 : 0), (m, p) => (p === '/checkout/sessions' ? 'silent' : 0), (m, p) => (p === '/checkout/sessions' ? 500 : 0), (m, p) => (p === '/checkout/sessions' ? 429 : 0)];
  for (const [i, fault] of down.entries()) {
    const w = await world();
    const install = String(fault).includes('customers');
    await w.send(install ? installed() : body());
    if (install) {
      const order = await id(w);
      await w.owner({ action: 'price', order, price: 300, shipping: 0 });
      await w.owner({ action: 'link', order, part: 'all' });
    } else {
      // a new price closes the page that was opened with the order, so the next press opens another
      await w.owner({ action: 'price', order: await id(w), price: 301, shipping: SHIP / 100 });
    }
    const token = await tokenOf(w), mails = w.mails.length;
    w.faults.stripe = fault;
    const res = await w.send({ action: 'pay', token });
    assert.equal(res.status, 502, `${i} ${JSON.stringify(res.body)}`);
    delete w.faults.stripe;
    const again = await w.send({ action: 'pay', token });
    assert.equal(again.status, 200, `${i} ${JSON.stringify(again.body)}`); assert.ok(again.body.pay);
    assert.equal(w.open().length, 1); assert.equal((await w.payments()).filter((p) => p.state === 'open').length, 1);
    assert.equal(w.mails.length, mails); assert.equal(await w.count(), 1);
  }
});

test('K7 the order request answers with the token when Stripe does not answer, and later steps wait until it does', async () => {
  for (const fault of ['silent', 500]) {
    const w = await world({ stripe: () => fault });
    const res = await w.send(body());
    assert.deepEqual(res.body, { number: 1001, kind: 'order', pay: null, token: await tokenOf(w) });
    assert.equal(w.mails.length, 0); assert.equal((await w.send({ action: 'pay', token: res.body.token })).status, 502);
    delete w.faults.stripe;
    const again = await w.send({ action: 'pay', token: res.body.token });
    assert.ok(again.body.pay); assert.equal(w.open().length, 1);
    w.pays();
    w.faults.stripe = () => fault;
    assert.equal((await w.returns([...w.sessions.values()].at(-1))).status, 502);
    assert.equal((await w.send({ action: 'pay', token: res.body.token })).status, 502);
    const read = await w.owner({ action: 'sync' });
    assert.equal(read.status, 200);
    assert.equal(read.body.half_down_over, 500);   // the page offers half down from the same number
    assert.equal(w.mails.length, 0, 'no email says paid');
    delete w.faults.stripe;
    await w.owner({ action: 'sync' });
    assert.equal(w.customerMail().length, 1, 'sync finds the payment both others missed');
  }
});

/* ---------- refunds ---------- */

test('D8 a refund made in Stripe shows up: after Refresh for a paid order, by sync for a cancelled one, told once', async () => {
  let w = await paidOrder();
  const [p] = await w.payments();
  w.intents.set(p.payment_intent, 1000);
  await w.owner({ action: 'sync' });
  assert.equal((await w.payments())[0].refunded, 0, 'sync reads refunds of cancelled orders only');
  await w.owner({ action: 'check', order: p.order_id });
  await w.owner({ action: 'check', order: p.order_id });
  assert.deepEqual((await w.payments()).map((x) => [x.state, x.refunded]), [['part refunded', 1000]]);
  assert.equal(w.card().comments.filter((c) => c.startsWith('Refund ')).length, 1);
  assert.ok(w.stripe.some((c) => c.path === '/payment_intents/' + p.payment_intent && c.query.includes('latest_charge')));

  w = await paidOrder();
  const [q] = await w.payments();
  await w.owner({ action: 'cancel', order: q.order_id });
  const mails = w.mails.length;
  w.intents.set(q.payment_intent, q.total);
  await w.owner({ action: 'sync' });
  assert.deepEqual((await w.payments()).map((x) => [x.state, x.refunded]), [['refunded', q.total]]);
  assert.equal(w.card().comments.filter((c) => c.startsWith('Refund ')).length, 1);
  await w.owner({ action: 'sync' });
  assert.equal(w.mails.length, mails);
  assert.equal(P.CHECKED_AT_ONCE, 20);
});

/* ---------- who may ask what ---------- */

test('D2 the pay page is told the order\'s money and pieces, never a name, email, phone or address', async () => {
  const w = await paidOrder();
  const token = await tokenOf(w);
  const res = await w.send({ action: 'pay_info', token });
  assert.deepEqual(Object.keys(res.body).sort(), ['cancelled', 'checking', 'due', 'fulfill', 'left', 'number', 'paid', 'pieces', 'price', 'shipping', 'test', 'waiting']);
  assert.deepEqual(res.body.pieces[0], { type: 'Boat name', text: 'Second Wind', size: NAME.size, price: NAME.price });
  assert.ok(!/maria|lopez|555|harbor|edgewater|32132/i.test(JSON.stringify(res.body)));
  for (const bad of [undefined, '', 'a'.repeat(43), token.slice(1), token + 'x', "' or 1=1"]) assert.equal((await w.send({ action: 'pay_info', token: bad })).status, 404);
  assert.deepEqual((await w.send({ action: 'pay', token })).body, { nothing: true });
});

test('D7 only the owner sets a price, sends a link, records a payment or checks', async () => {
  const w = await world();
  await w.send(installed());
  const order = await id(w);
  for (const action of ['price', 'link', 'record', 'check']) {
    for (const token of [undefined, 'other-token-12345']) {
      assert.equal((await w.send({ action, order, price: 1, amount: 1, how: 'cash', part: 'all' }, { token })).status, 401, action);
    }
  }
  assert.equal((await w.row()).price_cents, null);
  for (const bad of [{ price: 0 }, { price: -1 }, { price: '300' }, { price: 300, shipping: 5 }, { price: 1e9 }, {}]) assert.equal((await w.owner({ action: 'price', order, ...bad })).status, 400, JSON.stringify(bad));
});

test('the new function on the tables as they are today takes orders as before', async () => {
  const old = await database(FIRST);
  const w = await world({ db: old });
  const res = await w.send(body({ checked: undefined }));
  assert.equal(res.status, 200); assert.equal(w.customerMail().length, 1); assert.equal(w.shopMail().length, 1); assert.equal(w.cards.size, 1);
  assert.equal((await w.owner({ action: 'sync' })).status, 200);
  assert.equal((await w.owner({ action: 'cancel', order: (await w.row()).id })).body.error, null);
});

/* ---------- what must not be written down ---------- */

test('K9 no log line or answer holds a key, a token, an address or a name it should not', () => {
  const secrets = [SERVICE, LIVE, TEST, WHSEC, TTOKEN, TKEY, 're_SECRET'];
  const private_ = /maria|lopez|harbor way|edgewater|555-0100/i;
  assert.ok(LOGS.length > 5, 'something was logged');
  for (const line of LOGS) {
    for (const secret of secrets) assert.ok(!line.includes(secret), line);
    assert.ok(!private_.test(line), line);
    assert.ok(!/[A-Za-z0-9_-]{43}/.test(line), line);
  }
  assert.ok(ANSWERS.length > 50);
  for (const { action, status, body: out } of ANSWERS) {
    const text = JSON.stringify(out);
    for (const secret of secrets) assert.ok(!text.includes(secret), action + text);
    assert.ok(!private_.test(text), action + ' ' + status + ' ' + text);
    if (!(action === 'order' && out.pay === null)) assert.ok(!/"token"/.test(text), action + text);
  }
});
