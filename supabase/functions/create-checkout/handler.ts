/* ============================================================
   create-checkout/handler.ts — request handling for the `create-checkout` Edge Function

   Starts a Stripe Checkout session for ChemCalc Pro.
     POST { priceId, successUrl, cancelUrl }, with the caller's sign-in token as the Bearer token.

   The buyer is the owner of that token, as Supabase Auth names them. An email or account id in the body is ignored.
   Nothing is sold to an account that has Pro, or whose saved Stripe customer has a subscription that is still open.
   Nothing is sold when the profile or those subscriptions cannot be read.

   Answers: 200 { url }
            400 { error }        a price that is not sold
            401 { error }        no signed-in user
            405                  any method but POST and OPTIONS
            409 { error, code }  code 'already_pro' or 'has_subscription'
            500 { error }        Stripe or the function failed
            503 { error }        the account cannot be checked

   No imports: env and fetch are passed in, and the file also runs under Node in the tests.
   ============================================================ */

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  STRIPE_SECRET_KEY: string;
}

export interface Deps {
  env: Env;
  fetch: typeof fetch;
}

export const PRICES = [
  'price_1U1b72FiIkcVqHXIn9kpkCPQ', // monthly
  'price_1U1b8jFiIkcVqHXINIsKENRB', // annual
];

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': 'https://chemcalc.co',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const SITE = 'https://chemcalc.co';
const DEFAULT_SUCCESS = SITE + '/estimate.html?upgrade=success';
const DEFAULT_CANCEL = SITE + '/estimate.html?upgrade=cancelled';
const STRIPE_API = 'https://api.stripe.com/v1';
const OPEN_STATUSES = ['active', 'trialing', 'past_due', 'unpaid', 'paused'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The answer for a request that goes no further; the message is shown to the caller.
class Stop extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const unchecked = () => new Stop(503, 'Your account could not be checked. Please try again.');

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}

// The address when it is on https://chemcalc.co, else the fallback.
function siteAddress(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  try {
    const u = new URL(value);
    return u.origin === SITE && !u.username && !u.password ? value : fallback;
  } catch {
    return fallback;
  }
}

async function signedInUser(req: Request, d: Deps): Promise<{ id: string; email: string }> {
  const none = new Stop(401, 'Please sign in.');
  const m = /^Bearer\s+([A-Za-z0-9._~+\/-]+=*)$/.exec(req.headers.get('Authorization') ?? '');
  if (!m) throw none;
  const res = await d.fetch(`${d.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: d.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${m[1]}` },
  }).catch(() => null);
  if (!res || res.status >= 500) throw unchecked();
  if (!res.ok) throw none;
  const user = await res.json().catch(() => null) as { id?: unknown; email?: unknown } | null;
  if (!user || typeof user.id !== 'string' || !UUID_RE.test(user.id) || typeof user.email !== 'string' || !user.email) throw none;
  return { id: user.id, email: user.email };
}

interface Profile {
  tier: string | null;
  subscription_status: string | null;
  stripe_customer_id: string | null;
}

async function readProfile(d: Deps, uid: string): Promise<Profile> {
  const key = d.env.SUPABASE_SERVICE_ROLE_KEY;
  // A key that is a JWT goes in both headers; any other key goes in apikey only.
  const headers: Record<string, string> = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
  const res = await d.fetch(`${d.env.SUPABASE_URL}/rest/v1/profiles?id=eq.${uid}&select=tier,subscription_status,stripe_customer_id`, { headers })
    .catch(() => null);
  const rows = res && res.ok ? await res.json().catch(() => null) as Profile[] | null : null;
  if (!Array.isArray(rows) || rows.length !== 1) throw unchecked();
  return rows[0];
}

// Whether the customer has a subscription in one of OPEN_STATUSES. A customer that Stripe does not know has none.
async function hasOpenSubscription(d: Deps, customer: string): Promise<boolean> {
  let after = '';
  do {
    const query = new URLSearchParams({ customer, limit: '100', ...(after ? { starting_after: after } : {}) });
    const res = await d.fetch(`${STRIPE_API}/subscriptions?${query}`, { headers: { Authorization: `Bearer ${d.env.STRIPE_SECRET_KEY}` } })
      .catch(() => null);
    const list = res ? await res.json().catch(() => null) as
      { data?: Array<{ id?: string; status?: string }>; has_more?: boolean; error?: { code?: string; param?: string } } | null : null;
    if (res && !res.ok && list?.error?.code === 'resource_missing' && list.error.param === 'customer') return false;
    if (!res || !res.ok || !list || !Array.isArray(list.data)) throw unchecked();
    if (list.data.some((s) => OPEN_STATUSES.includes(s.status ?? ''))) return true;
    after = '';
    if (list.has_more) {
      after = list.data[list.data.length - 1]?.id ?? '';
      if (!after) throw unchecked();
    }
  } while (after);
  return false;
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: CORS_HEADERS });

  try {
    if (!d.env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is not set');
    const user = await signedInUser(req, d);

    const body = await req.json().catch(() => null) as { priceId?: unknown; successUrl?: unknown; cancelUrl?: unknown } | null;
    const priceId = body?.priceId;
    if (typeof priceId !== 'string' || !PRICES.includes(priceId)) throw new Stop(400, 'That plan is not sold.');

    const profile = await readProfile(d, user.id);
    if (profile.tier === 'pro' || profile.subscription_status === 'active') {
      throw new Stop(409, 'This account already has Pro.', 'already_pro');
    }
    if (profile.stripe_customer_id && await hasOpenSubscription(d, profile.stripe_customer_id)) {
      throw new Stop(409, 'This account already has a subscription.', 'has_subscription');
    }

    const params = new URLSearchParams({
      'mode':                             'subscription',
      'customer_email':                   user.email,
      'line_items[0][price]':             priceId,
      'line_items[0][quantity]':          '1',
      'success_url':                      siteAddress(body?.successUrl, DEFAULT_SUCCESS),
      'cancel_url':                       siteAddress(body?.cancelUrl, DEFAULT_CANCEL),
      'metadata[user_id]':                user.id,
      'subscription_data[metadata][user_id]': user.id,
    });
    const res = await d.fetch(`${STRIPE_API}/checkout/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${d.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const session = await res.json().catch(() => null) as { url?: string; error?: { type?: string; code?: string } } | null;
    if (!res.ok || !session?.url) {
      console.error('create-checkout: Stripe refused the session', res.status, session?.error?.type ?? '', session?.error?.code ?? '');
      return reply(500, { error: 'Stripe error' });
    }
    return reply(200, { url: session.url });
  } catch (err) {
    if (err instanceof Stop) return reply(err.status, { error: err.message, ...(err.code ? { code: err.code } : {}) });
    console.error('create-checkout failed:', (err as Error).name);
    return reply(500, { error: 'Internal server error' });
  }
}
