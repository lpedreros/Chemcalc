// Tests for supabase/functions/stripe-webhook/handler.ts.   node --test tools/verify/stripe_webhook_handler.test.mjs
// (Node 22.18+/24: runs the .ts directly). Supabase and Stripe are the fakes in stripe_fakes.mjs.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { handle, sameText, HANDLED } from '../../supabase/functions/stripe-webhook/handler.ts';
import { createWorld, profile, subscription, ENV, UID, OTHER_UID } from './stripe_fakes.mjs';

const URL_FN = 'https://proj.supabase.co/functions/v1/stripe-webhook';
const NOW = 1_800_000_000;   // seconds
let w; let logged;
beforeEach(() => {
  logged = [];
  console.error = console.log = (...a) => logged.push(a.map(String).join(' '));
});

const sign = (payload, { at = NOW, secret = ENV.STRIPE_WEBHOOK_SECRET } = {}) => createHmac('sha256', secret).update(`${at}.${payload}`).digest('hex');
// Each handled event with the subscription id where its object holds it.
const EVENTS = {
  'checkout.session.completed': (id) => ({ object: 'checkout.session', subscription: id, customer: 'cus_1' }),
  'customer.subscription.updated': (id) => ({ object: 'subscription', id, status: 'from-the-event' }),
  'customer.subscription.deleted': (id) => ({ object: 'subscription', id, status: 'from-the-event' }),
  'invoice.paid': (id) => ({ object: 'invoice', id: 'in_1', parent: { type: 'subscription_details', subscription_details: { subscription: id } } }),
  'invoice.payment_failed': (id) => ({ object: 'invoice', id: 'in_1', parent: { type: 'subscription_details', subscription_details: { subscription: id } } }),
};
const post = (type, object, { header, payload, at = NOW, env = ENV, method = 'POST' } = {}) => {
  const body = payload ?? JSON.stringify({ id: 'evt_1', type, data: { object } });
  return handle(new Request(URL_FN, {
    method,
    headers: { 'stripe-signature': header ?? `t=${at},v1=${sign(body, { at })}` },
    body: method === 'POST' ? body : undefined,
  }), { env, fetch: w.fetch, now: () => NOW * 1000 });
};
const event = (type, id = 'sub_1', options) => post(type, EVENTS[type](id), options);
const world = (over, subscriptions) => { w = createWorld({ profiles: [profile(over)], subscriptions }); return w; };
const row = () => { const { tier, subscription_status, stripe_customer_id, stripe_subscription_id } = w.profiles[0]; return [tier, subscription_status, stripe_customer_id, stripe_subscription_id]; };
const writes = () => w.calls.filter((c) => c.method === 'PATCH');
const paying = { tier: 'pro', subscription_status: 'active', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' };

test('the profile follows the state the subscription has in Stripe, whatever the event says or the order it arrives in', async () => {
  world(paying, [subscription('sub_1')]);
  for (const type of ['invoice.payment_failed', 'customer.subscription.deleted']) assert.equal((await event(type)).status, 200);
  assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_1']);
  world(paying, [subscription('sub_1', { status: 'canceled' })]);
  for (const type of ['invoice.paid', 'checkout.session.completed']) assert.equal((await event(type)).status, 200);
  assert.deepEqual(row(), ['free', 'cancelled', 'cus_1', null]);
});

test('the five events are handled, each with the subscription id from its own place; others are answered 200 and ignored', async () => {
  assert.deepEqual(HANDLED, Object.keys(EVENTS));
  for (const type of HANDLED) {
    world({}, [subscription('sub_1')]);
    const res = await event(type);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { received: true });
    assert.ok(w.calls.some((c) => c.path === '/v1/subscriptions/sub_1'), type);
    assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_1'], type);
  }
  world({}, [subscription('sub_1')]);
  await post('checkout.session.completed', { subscription: { id: 'sub_1', object: 'subscription' } });
  assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_1'], 'an expanded subscription');
  world({}, [subscription('sub_1')]);
  for (const [type, object] of [['customer.subscription.created', { id: 'sub_1' }], ['customer.subscription.paused', { id: 'sub_1' }],
    ['invoice.finalized', EVENTS['invoice.paid']('sub_1')], ['checkout.session.expired', { subscription: 'sub_1' }], ['charge.refunded', { id: 'ch_1' }]]) {
    assert.equal((await post(type, object)).status, 200, type);
  }
  for (const object of [{ subscription: null }, { parent: null }, {}]) assert.equal((await post('invoice.paid', object)).status, 200);
  assert.equal((await post('invoice.paid', { subscription: 'sub_1' })).status, 200, 'an invoice holds the id under parent only');
  assert.equal(w.calls.length, 0);
});

test("active or trialing: tier 'pro', status 'active', both Stripe ids saved", async () => {
  for (const status of ['active', 'trialing']) {
    world({ tier: 'free', subscription_status: 'past_due' }, [subscription('sub_1', { status })]);
    await event('customer.subscription.updated');
    assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_1'], status);
  }
});

test("past_due, unpaid or paused: tier 'free', status 'past_due', ids kept", async () => {
  for (const status of ['past_due', 'unpaid', 'paused']) {
    world(paying, [subscription('sub_1', { status })]);
    await event('invoice.payment_failed');
    assert.deepEqual(row(), ['free', 'past_due', 'cus_1', 'sub_1'], status);
  }
});

test("canceled or incomplete_expired: tier 'free', status 'cancelled', subscription id cleared", async () => {
  for (const status of ['canceled', 'incomplete_expired']) {
    world(paying, [subscription('sub_1', { status })]);
    await event('customer.subscription.deleted');
    assert.deepEqual(row(), ['free', 'cancelled', 'cus_1', null], status);
  }
});

test('incomplete: nothing is written', async () => {
  for (const before of [{}, paying]) {
    world(before, [subscription('sub_1', { status: 'incomplete' })]);
    assert.equal((await event('customer.subscription.updated')).status, 200);
    assert.equal(writes().length, 0);
  }
});

test("the account is the one the subscription's user_id metadata names, else the one with its customer id", async () => {
  const other = profile({ id: OTHER_UID, stripe_customer_id: 'cus_1' });
  w = createWorld({ profiles: [profile(), other], subscriptions: [subscription('sub_1')] });
  await event('invoice.paid');
  assert.deepEqual(w.profiles.map((p) => p.tier), ['pro', 'free'], 'the metadata comes first');
  for (const metadata of [{}, { user_id: 'not-an-id' }, { user_id: '33333333-3333-4333-8333-333333333333' }]) {
    w = createWorld({ profiles: [profile(), other], subscriptions: [subscription('sub_1', { metadata })] });
    assert.equal((await event('invoice.paid')).status, 200);
    assert.deepEqual(w.profiles.map((p) => p.tier), ['free', 'pro'], JSON.stringify(metadata));
  }
});

test('Pro is taken away only when the saved subscription id is the one that ended or failed', async () => {
  for (const status of ['past_due', 'unpaid', 'paused', 'canceled', 'incomplete_expired']) {
    // an old subscription, for an account that has a newer one
    world({ ...paying, stripe_subscription_id: 'sub_new' }, [subscription('sub_1', { status }), subscription('sub_new', { created: 2000 })]);
    await event('customer.subscription.updated');
    assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_new'], status);
    // an account given Pro without paying
    world({ tier: 'pro', subscription_status: 'inactive' }, [subscription('sub_1', { status })]);
    await event('customer.subscription.updated');
    assert.deepEqual(row(), ['pro', 'inactive', null, null], status);
    assert.equal(writes().length, 0);
  }
  // an older subscription that comes back on leaves the newer saved one in place, so its end takes nothing away
  world({ ...paying, stripe_customer_id: 'cus_2', stripe_subscription_id: 'sub_new' }, [subscription('sub_1', { status: 'active' }), subscription('sub_new', { customer: 'cus_2', created: 2000 })]);
  await event('invoice.paid');
  assert.deepEqual(row(), ['pro', 'active', 'cus_2', 'sub_new']);
  w.subscriptions[0].status = 'canceled';
  await event('customer.subscription.deleted');
  assert.deepEqual(row(), ['pro', 'active', 'cus_2', 'sub_new']);
  // a newer subscription, or a saved one that is over or unknown, is replaced
  for (const saved of [[subscription('sub_old', { created: 10 })], [subscription('sub_old', { status: 'canceled', created: 5000 })], []]) {
    world({ ...paying, stripe_subscription_id: 'sub_old' }, [subscription('sub_1'), ...saved]);
    await event('invoice.paid');
    assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_1']);
  }
});

test('a failed read or write is 500, so Stripe sends the event again', async () => {
  for (const [name, how] of [['subscriptions.read', 500], ['subscriptions.read', 404], ['subscriptions.read', 'network'], ['profiles.read', 500], ['profiles.read', 'network'], ['profiles.write', 500], ['profiles.write', 'network']]) {
    world({}, [subscription('sub_1')]);
    w.fail[name] = how;
    assert.equal((await event('checkout.session.completed')).status, 500, `${name} ${how}`);
    assert.deepEqual(row(), ['free', 'inactive', null, null]);
  }
  world({}, [subscription('sub_1')]);
  assert.equal((await event('invoice.paid', 'sub_1', { env: { ...ENV, STRIPE_SECRET_KEY: '' } })).status, 500);
  assert.equal((await event('invoice.paid', 'sub_1', { env: { ...ENV, STRIPE_WEBHOOK_SECRET: '' } })).status, 500);
});

test('an event for an account that does not exist is logged and answered 200', async () => {
  w = createWorld({ profiles: [], subscriptions: [subscription('sub_1')] });
  assert.equal((await event('customer.subscription.updated')).status, 200);
  assert.equal(writes().length, 0);
  assert.ok(logged.some((line) => line.includes('no account') && line.includes('sub_1')));
});

test('the same event twice gives the same result', async () => {
  for (const status of ['active', 'past_due', 'canceled']) {
    world(paying, [subscription('sub_1', { status })]);
    assert.equal((await event('customer.subscription.updated')).status, 200);
    const once = row();
    assert.equal((await event('customer.subscription.updated')).status, 200);
    assert.deepEqual(row(), once, status);
  }
});

// Stops the first request that matches, at that point of the fake. `held` resolves once it is there; release() lets it on.
function hold(matches, point = 'before') {
  let reached; let release; let taken = false;
  const held = new Promise((done) => { reached = done; });
  const gate = new Promise((done) => { release = done; });
  w[point] = async (call) => { if (!taken && matches(call)) { taken = true; reached(); await gate; } };
  return { held, release };
}
const aWrite = (c) => c.method === 'PATCH';
const aLook = (c) => c.method === 'GET' && c.path === '/rest/v1/profiles';

test('two events cross and the older state is written last: the profile ends as Stripe holds it', async () => {
  world(paying, [subscription('sub_1')]);
  const write = hold(aWrite);
  const first = event('customer.subscription.updated');   // reads 'active'
  await write.held;
  w.subscriptions[0].status = 'canceled';
  assert.equal((await event('customer.subscription.deleted')).status, 200);
  assert.deepEqual(row(), ['free', 'cancelled', 'cus_1', null]);
  write.release();
  assert.equal((await first).status, 200);
  assert.deepEqual(row(), ['free', 'cancelled', 'cus_1', null]);
});

test('two events cross and the older state is written first, after the newer one has looked at the account: the same', async () => {
  world({}, [subscription('sub_1')]);
  const write = hold(aWrite);
  const first = event('checkout.session.completed');      // reads 'active'
  await write.held;
  w.subscriptions[0].status = 'canceled';
  const look = hold(aLook, 'after');
  const second = event('customer.subscription.deleted');  // sees an account that does not have the subscription yet
  await look.held;
  write.release();
  assert.equal((await first).status, 200);
  look.release();
  assert.equal((await second).status, 200);
  assert.deepEqual(row(), ['free', 'cancelled', 'cus_1', null]);
});

test('a past_due written after the payment has gone through leaves Pro on', async () => {
  world(paying, [subscription('sub_1', { status: 'past_due' })]);
  const write = hold(aWrite);
  const first = event('invoice.payment_failed');
  await write.held;
  w.subscriptions[0].status = 'active';
  assert.equal((await event('invoice.paid')).status, 200);
  write.release();
  assert.equal((await first).status, 200);
  assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_1']);
});

test('a status that changes at every read: three writes, then 500 so Stripe sends the event again', async () => {
  const reading = (statuses) => {
    world(paying, [subscription('sub_1')]);
    const count = { reads: 0 };
    w.before = (c) => { if (c.path === '/v1/subscriptions/sub_1') w.subscriptions[0].status = statuses[count.reads++ % statuses.length]; };
    return count;
  };
  let count = reading(['active', 'past_due']);
  assert.equal((await event('invoice.paid')).status, 500);
  assert.deepEqual([writes().length, count.reads], [3, 4]);
  count = reading(['active', 'past_due', 'past_due']);    // still after the second write
  assert.equal((await event('invoice.paid')).status, 200);
  assert.deepEqual([writes().length, count.reads], [2, 3]);
  assert.deepEqual(row(), ['free', 'past_due', 'cus_1', 'sub_1']);
});

test('a second read that fails is 500, and the event sent again ends the work', async () => {
  for (const how of [500, 404, 'network']) {
    world({}, [subscription('sub_1')]);
    let reads = 0;
    w.before = (c) => { if (c.path === '/v1/subscriptions/sub_1' && ++reads === 2) w.fail['subscriptions.read'] = how; };
    assert.equal((await event('checkout.session.completed')).status, 500, String(how));
    w.before = null;
    w.fail = {};
    assert.equal((await event('checkout.session.completed')).status, 200);
    assert.deepEqual(row(), ['pro', 'active', 'cus_1', 'sub_1']);
  }
});

test('the signature check accepts any v1 signature in the header', async () => {
  const payload = JSON.stringify({ type: 'invoice.paid', data: { object: EVENTS['invoice.paid']('sub_1') } });
  for (const header of [`t=${NOW},v1=${'0'.repeat(64)},v1=${sign(payload)}`, `t=${NOW},v1=${sign(payload)},v1=${'0'.repeat(64)},v0=abc`]) {
    world({}, [subscription('sub_1')]);
    assert.equal((await post('invoice.paid', null, { payload, header })).status, 200);
    assert.equal(row()[0], 'pro');
  }
});

test('signatures are compared in constant time: every character is read, wherever the first difference is', () => {
  const read = (text) => ({ length: text.length, reads: 0, charCodeAt(i) { this.reads++; return text.charCodeAt(i); } });
  for (const [a, b, same] of [['a'.repeat(64), 'a'.repeat(64), true], ['b' + 'a'.repeat(63), 'a'.repeat(64), false], ['a'.repeat(63) + 'b', 'a'.repeat(64), false]]) {
    const left = read(a);
    assert.equal(sameText(left, read(b)), same);
    assert.equal(left.reads, 64);
  }
  assert.equal(sameText('ab', 'abc'), false);
  const source = readFileSync(new URL('../../supabase/functions/stripe-webhook/handler.ts', import.meta.url), 'utf8');
  assert.match(source, /sameText\(signature, expected\)/);
  assert.doesNotMatch(source, /signature\s*[!=]==?\s*expected|expected\s*[!=]==?\s*signature|includes\(expected\)/);
});

test('a timestamp more than 5 minutes off is refused, either way', async () => {
  for (const [offset, status] of [[0, 200], [-299, 200], [299, 200], [-301, 400], [301, 400]]) {
    world({}, [subscription('sub_1')]);
    assert.equal((await event('invoice.paid', 'sub_1', { at: NOW + offset })).status, status, String(offset));
    assert.equal(w.calls.length > 0, status === 200);
  }
});

test('a bad signature is 400, and nothing is read or written', async () => {
  world({}, [subscription('sub_1')]);
  const payload = JSON.stringify({ type: 'invoice.paid', data: { object: EVENTS['invoice.paid']('sub_1') } });
  const good = sign(payload);
  for (const header of ['', 'nonsense', `t=${NOW}`, `v1=${good}`, `t=${NOW},v1=`, `t=${NOW},v1=${good.slice(0, -1)}${good.endsWith('0') ? '1' : '0'}`,
    `t=${NOW},v1=${sign(payload, { secret: 'another' })}`, `t=${NOW + 1},v1=${good}`, `t=${NOW},v0=${good}`]) {
    assert.equal((await post('invoice.paid', null, { payload, header })).status, 400, header);
  }
  assert.equal((await post('invoice.paid', null, { payload: payload.replace('sub_1', 'sub_2'), header: `t=${NOW},v1=${good}` })).status, 400, 'a changed body');
  assert.equal(w.calls.length, 0);
});
