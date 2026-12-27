// A fake Supabase project (auth and profiles) and a fake Stripe for the create-checkout and stripe-webhook tests.
// Every request is recorded in `calls` and answered from the world's own tables; nothing leaves the process.
export const UID = '11111111-1111-4111-8111-111111111111';
export const OTHER_UID = '22222222-2222-4222-8222-222222222222';
export const ENV = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key-for-tests',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key-for-tests',
  STRIPE_SECRET_KEY: 'stripe-key-for-tests',
  STRIPE_WEBHOOK_SECRET: 'signing-secret-for-tests',
};
export const EMAIL = 'buyer@example.test';

export const profile = (over = {}) => ({ id: UID, tier: 'free', subscription_status: 'inactive', stripe_customer_id: null, stripe_subscription_id: null, ...over });
export const subscription = (id, over = {}) => ({ id, status: 'active', customer: 'cus_1', created: 1000, metadata: { user_id: UID }, ...over });

export function createWorld({ profiles = [profile()], subscriptions = [], users = { tokBuyer: { id: UID, email: EMAIL } } } = {}) {
  const w = {
    users,
    profiles: profiles.map((p) => ({ ...p })),
    subscriptions: subscriptions.map((s) => ({ ...s })),
    calls: [],
    fail: {},          // 'auth', 'profiles.read', 'profiles.write', 'subscriptions.list', 'subscriptions.read', 'checkout': the status to answer with, or 'network'
    pageSize: 100,
    before: null,      // async (call) => {}: runs before a request is answered
    after: null,       // async (call) => {}: runs once the answer is made, before the caller has it
    checkoutError:{ type: 'invalid_request_error', code: 'parameter_invalid', message: 'Refused for buyer@example.test with stripe-key-for-tests' },
  };
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const failed = (name) => {
    if (w.fail[name] === 'network') throw new TypeError('fetch failed');
    return w.fail[name] ? json(w.fail[name], { error: { message: 'failure' }, message: 'failure' }) : null;
  };
  const known = () => new Set([...w.profiles.map((p) => p.stripe_customer_id), ...w.subscriptions.map((s) => s.customer)]);

  w.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? init.body : undefined;
    const call = { method, url: url.href, host: url.host, path: url.pathname, query: url.search, headers, body };
    w.calls.push(call);
    if (w.before) await w.before(call);
    const response = answer(url, method, headers, body);
    if (w.after) await w.after(call);
    return response;
  };

  function answer(url, method, headers, body) {
    if (url.host === 'api.stripe.com') {
      if (headers.get('authorization') !== `Bearer ${ENV.STRIPE_SECRET_KEY}`) return json(401, { error: { message: 'bad key' } });
      if (url.pathname === '/v1/checkout/sessions' && method === 'POST') {
        if (w.fail.checkout) { if (w.fail.checkout === 'network') throw new TypeError('fetch failed'); return json(w.fail.checkout, { error: w.checkoutError }); }
        return json(200, { id: 'cs_1', url: 'https://checkout.example.test/cs_1' });
      }
      if (url.pathname === '/v1/subscriptions' && method === 'GET') {
        const bad = failed('subscriptions.list');
        if (bad) return bad;
        const customer = url.searchParams.get('customer');
        if (!known().has(customer) || w.unknownCustomer === customer) {
          return json(400, { error: { type: 'invalid_request_error', code: 'resource_missing', param: 'customer', message: 'No such customer' } });
        }
        const all = w.subscriptions.filter((s) => s.customer === customer && s.status !== 'canceled');
        const from = url.searchParams.has('starting_after') ? all.findIndex((s) => s.id === url.searchParams.get('starting_after')) + 1 : 0;
        const size = Math.min(w.pageSize, Number(url.searchParams.get('limit') ?? 10));
        return json(200, { object: 'list', data: all.slice(from, from + size), has_more: from + size < all.length });
      }
      const one = /^\/v1\/subscriptions\/([^/]+)$/.exec(url.pathname);
      if (one && method === 'GET') {
        const bad = failed('subscriptions.read');
        if (bad) return bad;
        const found = w.subscriptions.find((s) => s.id === decodeURIComponent(one[1]));
        return found ? json(200, found) : json(404, { error: { code: 'resource_missing' } });
      }
    }

    if (url.host === 'proj.supabase.co') {
      if (url.pathname === '/auth/v1/user') {
        const bad = failed('auth');
        if (bad) return bad;
        const user = w.users[(headers.get('authorization') ?? '').replace(/^Bearer /, '')];
        return user && headers.get('apikey') === ENV.SUPABASE_ANON_KEY ? json(200, user) : json(401, { message: 'invalid token' });
      }
      if (url.pathname === '/rest/v1/profiles') {
        if (headers.get('apikey') !== ENV.SUPABASE_SERVICE_ROLE_KEY) return json(401, { message: 'service key required' });
        const bad = failed(method === 'GET' ? 'profiles.read' : 'profiles.write');
        if (bad) return bad;
        const filters = [...url.searchParams].filter(([k]) => k !== 'select').map(([k, v]) => [k, v.replace(/^eq\./, '')]);
        const rows = w.profiles.filter((p) => filters.every(([k, v]) => String(p[k]) === v));
        if (method === 'GET') {
          const columns = url.searchParams.get('select').split(',');
          return json(200, rows.map((p) => Object.fromEntries(columns.map((c) => [c, p[c]]))));
        }
        if (method === 'PATCH') { rows.forEach((p) => Object.assign(p, JSON.parse(body))); return json(204); }
      }
    }
    throw new Error(`unexpected request: ${method} ${url.href}`);
  }
  return w;
}
