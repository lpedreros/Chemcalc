// Tests for supabase/functions/create-checkout/handler.ts.   node --test tools/verify/create_checkout_handler.test.mjs
// (Node 22.18+/24: runs the .ts directly). Supabase and Stripe are the fakes in stripe_fakes.mjs.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handle, PRICES, CORS_HEADERS } from '../../supabase/functions/create-checkout/handler.ts';
import { createWorld, profile, subscription, ENV, UID, OTHER_UID, EMAIL } from './stripe_fakes.mjs';

const URL_FN = 'https://proj.supabase.co/functions/v1/create-checkout';
const [MONTHLY, ANNUAL] = PRICES;
const WELCOME = 'https://chemcalc.co/estimate.html?upgrade=success';
let w; let logged;
beforeEach(() => {
  w = createWorld();
  logged = [];
  console.error = console.log = (...a) => logged.push(a.map(String).join(' '));
});

// What the site's page sends.
const pageBody = (over = {}) => ({ priceId: MONTHLY, email: EMAIL, userId: UID, successUrl: WELCOME, cancelUrl: 'https://chemcalc.co/estimate.html', ...over });
const call = (body = pageBody(), { token = 'tokBuyer', method = 'POST', raw, env = ENV } = {}) =>
  handle(new Request(URL_FN, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), Origin: 'https://chemcalc.co' },
    body: method === 'POST' ? (raw ?? JSON.stringify(body)) : undefined,
  }), { env, fetch: w.fetch });
const stripeCalls = () => w.calls.filter((c) => c.host === 'api.stripe.com');
const sessions = () => stripeCalls().filter((c) => c.path === '/v1/checkout/sessions');
const sent = () => Object.fromEntries(new URLSearchParams(sessions().at(-1).body));
const answered = async (res, status, code) => {
  assert.equal(res.status, status);
  const body = await res.json();
  assert.equal(body.code, code);
  return body;
};

test('the account and its email come from the sign-in token; what the page sends for them is ignored', async () => {
  assert.equal((await call(pageBody({ email: 'someone@else.example', userId: OTHER_UID }))).status, 200);
  const p = sent();
  assert.deepEqual([p.customer_email, p['metadata[user_id]'], p['subscription_data[metadata][user_id]']], [EMAIL, UID, UID]);
  assert.ok(w.calls.filter((c) => c.path === '/rest/v1/profiles').every((c) => c.query.includes(`id=eq.${UID}`)));
});

test('no valid user: 401, and Stripe is not called', async () => {
  for (const token of [null, 'not-a-token', ENV.SUPABASE_ANON_KEY]) await answered(await call(pageBody(), { token }), 401);
  w.users.tokNoEmail = { id: UID };
  await answered(await call(pageBody(), { token: 'tokNoEmail' }), 401);
  assert.equal(stripeCalls().length, 0);
});

test('only the two current prices are sold; anything else is 400', async () => {
  assert.deepEqual(PRICES, ['price_1U1b72FiIkcVqHXIn9kpkCPQ', 'price_1U1b8jFiIkcVqHXINIsKENRB']);
  for (const priceId of PRICES) assert.equal((await call(pageBody({ priceId }))).status, 200);
  const before = sessions().length;
  for (const priceId of ['price_1OldOrOtherPrice', '', undefined, 5, [MONTHLY]]) await answered(await call(pageBody({ priceId })), 400);
  await answered(await call(null, { raw: 'not json' }), 400);
  await answered(await call(null, { raw: 'null' }), 400);
  assert.equal(sessions().length, before);
});

test("an account with Pro (tier 'pro' or status 'active') gets 409 already_pro, and Stripe is not called", async () => {
  for (const has of [{ tier: 'pro' }, { subscription_status: 'active' }]) {
    w = createWorld({ profiles: [profile({ ...has, stripe_customer_id: 'cus_1' })] });
    await answered(await call(), 409, 'already_pro');
    assert.equal(stripeCalls().length, 0);
  }
});

test('a saved customer with a subscription that is active, trialing, past_due, unpaid or paused gets 409 has_subscription and no checkout', async () => {
  const saved = [profile({ stripe_customer_id: 'cus_1' })];
  for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'paused']) {
    w = createWorld({ profiles: saved, subscriptions: [subscription('sub_old', { status: 'canceled' }), subscription('sub_1', { status })] });
    await answered(await call(), 409, 'has_subscription');
    assert.equal(sessions().length, 0, status);
  }
  // the open one is on the second page
  w = createWorld({ profiles: saved, subscriptions: [subscription('sub_a', { status: 'incomplete_expired' }), subscription('sub_b', { status: 'past_due' })] });
  w.pageSize = 1;
  await answered(await call(), 409, 'has_subscription');
  assert.equal(sessions().length, 0);
  for (const status of ['canceled', 'incomplete', 'incomplete_expired']) {
    w = createWorld({ profiles: saved, subscriptions: [subscription('sub_1', { status })] });
    assert.equal((await call()).status, 200, status);
  }
});

test('a saved customer that Stripe does not know has no subscription, and the sale goes ahead', async () => {
  w = createWorld({ profiles: [profile({ stripe_customer_id: 'cus_gone' })] });
  w.unknownCustomer = 'cus_gone';
  assert.equal((await call()).status, 200);
  assert.equal(sessions().length, 1);
});

test('a profile or subscription list that cannot be read is 503 and no checkout', async () => {
  const saved = [profile({ stripe_customer_id: 'cus_1' })];
  for (const [name, how] of [['auth', 500], ['auth', 'network'], ['profiles.read', 500], ['profiles.read', 'network'], ['subscriptions.list', 500], ['subscriptions.list', 401], ['subscriptions.list', 'network']]) {
    w = createWorld({ profiles: saved, subscriptions: [subscription('sub_1', { status: 'canceled' })] });
    w.fail[name] = how;
    await answered(await call(), 503);
    assert.equal(sessions().length, 0, `${name} ${how}`);
  }
  w = createWorld({ profiles: [] });
  await answered(await call(), 503);
  assert.equal(sessions().length, 0, 'no profile row');
});

test('the success and cancel addresses are used only when they are https://chemcalc.co addresses', async () => {
  for (const address of ['https://chemcalc.co/estimate.html?upgrade=success', 'https://chemcalc.co/kits.html?x=1#top']) {
    await call(pageBody({ successUrl: address, cancelUrl: address }));
    assert.deepEqual([sent().success_url, sent().cancel_url], [address, address]);
  }
  for (const address of ['http://chemcalc.co/a', 'https://testing.chemcalc.co/a', 'https://chemcalc.co.evil.example/a', 'https://chemcalc.co@evil.example/a', 'https://evil.example/?u=https://chemcalc.co', 'https://chemcalc.co:8443/a', 'javascript:alert(1)', '/estimate.html', '', 7, undefined]) {
    await call(pageBody({ successUrl: address, cancelUrl: address }));
    assert.deepEqual([sent().success_url, sent().cancel_url],
      ['https://chemcalc.co/estimate.html?upgrade=success', 'https://chemcalc.co/estimate.html?upgrade=cancelled'], String(address));
  }
});

test('a Free account gets the same Stripe request as the live function sends, and the answer is { url }', async () => {
  const res = await call(pageBody({ priceId: ANNUAL }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { url: 'https://checkout.example.test/cs_1' });
  const [request] = sessions();
  assert.equal(request.method, 'POST');
  assert.equal(request.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(request.headers.get('content-type'), 'application/x-www-form-urlencoded');
  assert.equal(request.headers.get('authorization'), `Bearer ${ENV.STRIPE_SECRET_KEY}`);
  assert.equal(request.body, new URLSearchParams({
    mode: 'subscription', customer_email: EMAIL, 'line_items[0][price]': ANNUAL, 'line_items[0][quantity]': '1', success_url: WELCOME,
    cancel_url: 'https://chemcalc.co/estimate.html', 'metadata[user_id]': UID, 'subscription_data[metadata][user_id]': UID,
  }).toString());
});

test('allowed origin, methods and headers are unchanged, and every answer to the page carries them', async () => {
  assert.deepEqual(CORS_HEADERS, { 'Access-Control-Allow-Origin': 'https://chemcalc.co', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' });
  const answers = [await call(null, { method: 'OPTIONS' }), await call(null, { method: 'GET' }), await call(), await call(pageBody({ priceId: 'x' })), await call(pageBody(), { token: null })];
  w = createWorld({ profiles: [profile({ tier: 'pro' })] }); answers.push(await call());
  w = createWorld(); w.fail.checkout = 402; answers.push(await call());
  w = createWorld(); w.fail['profiles.read'] = 500; answers.push(await call());
  answers.push(await call(pageBody(), { env: { ...ENV, STRIPE_SECRET_KEY: '' } }));
  assert.deepEqual(answers.map((r) => r.status), [204, 405, 200, 400, 401, 409, 500, 503, 500]);
  for (const r of answers) for (const [name, value] of Object.entries(CORS_HEADERS)) assert.equal(r.headers.get(name), value, `${r.status} ${name}`);
});

test("Stripe's error text is not passed on, and no email, token or key is logged", async () => {
  for (const how of [400, 'network']) {
    w.fail.checkout = how;
    const res = await call();
    assert.equal(res.status, 500);
    const text = await res.text();
    for (const secret of [EMAIL, ENV.STRIPE_SECRET_KEY, 'Refused for']) assert.ok(!text.includes(secret), secret);
  }
  assert.ok(logged.length >= 2);
  for (const secret of [EMAIL, 'tokBuyer', ENV.STRIPE_SECRET_KEY, ENV.SUPABASE_SERVICE_ROLE_KEY, ENV.SUPABASE_ANON_KEY, 'Refused for']) {
    assert.ok(!logged.join('\n').includes(secret), secret);
  }
});

test("the live page's request (priceId, email, userId, successUrl, cancelUrl) is answered with { url }", async () => {
  for (const priceId of PRICES) {
    const res = await call({ priceId, email: EMAIL, userId: UID, successUrl: WELCOME, cancelUrl: 'https://chemcalc.co/services.html' });
    assert.equal(res.status, 200);
    assert.ok((await res.json()).url);
    assert.equal(sent().cancel_url, 'https://chemcalc.co/services.html');
  }
});
