/* ============================================================
   stripe-webhook/handler.ts — request handling for the `stripe-webhook` Edge Function

   Keeps a profile's plan in step with its Stripe subscription.

   For each handled event the subscription is read from Stripe, and the profile is written from the state it is in then:
     active, trialing              tier 'pro',  subscription_status 'active', customer and subscription ids saved
     past_due, unpaid, paused      tier 'free', subscription_status 'past_due', ids kept
     canceled, incomplete_expired  tier 'free', subscription_status 'cancelled', subscription id cleared
     incomplete                    nothing is written

   Pro is taken away only from a profile whose saved subscription id is that subscription. A profile whose saved
   subscription is newer and still on keeps its saved ids when an older one is on too.

   After a write the subscription is read again. When its status is no longer the one written from, the profile is
   written again from the new state, three writes at most.

   Handled events, and where each object holds the subscription id:
     checkout.session.completed                       object.subscription
     customer.subscription.updated, .deleted          object.id
     invoice.paid, invoice.payment_failed             object.parent.subscription_details.subscription
   Any other event is answered 200 and ignored.

   One kind of event is not a subscription's: checkout.session.completed of a session in mode 'payment' whose metadata
   kind is 'lettering'. Its session id is posted to lettering-order, which reads the session from Stripe itself; 200 or
   404 from it is answered 200, anything else 500.

   The account is the one the subscription's user_id metadata names, else the one with its Stripe customer id.

   Answers: 200 handled, ignored, or no such account
            400 bad signature; nothing is read or written
            500 a read or a write failed, or the status was still changing after the third write; Stripe sends the
                event again

   No imports: env, fetch and the clock are passed in, and the file also runs under Node in the tests.
   ============================================================ */

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
}

export interface Deps {
  env: Env;
  fetch: typeof fetch;
  now?: () => number; // milliseconds
}

export const HANDLED = [
  'checkout.session.completed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
];

const STRIPE_API = 'https://api.stripe.com/v1';
const TOLERANCE_SECONDS = 300;
const SUBSCRIPTION_RE = /^sub_[A-Za-z0-9_]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = 'id,stripe_subscription_id';
const ON = ['active', 'trialing'];
const MAX_WRITES = 3;

interface Subscription {
  id: string;
  status: string;
  customer: string | { id: string } | null;
  created: number;
  metadata?: { user_id?: string } | null;
}

interface Profile {
  id: string;
  stripe_subscription_id: string | null;
}

/* ---------- signature ---------- */

// Compares two texts in a time that depends on their length alone.
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return different === 0;
}

// True when one of the header's v1 signatures signs the payload and its timestamp is within the tolerance.
async function signed(payload: string, header: string, secret: string, now: number): Promise<boolean> {
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [name, value = ''] = part.trim().split('=');
    if (name === 't') timestamp = value;
    if (name === 'v1') signatures.push(value);
  }
  if (!/^\d+$/.test(timestamp) || !signatures.length) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${payload}`));
  const expected = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, '0')).join('');
  let found = false;
  for (const signature of signatures) found = sameText(signature, expected) || found;
  return found;
}

/* ---------- Stripe and Supabase ---------- */

function subscriptionIdOf(type: string, object: Record<string, any>): string {
  const held = type === 'checkout.session.completed' ? object?.subscription
    : type.startsWith('customer.subscription.') ? object?.id
    : object?.parent?.subscription_details?.subscription;
  const id = typeof held === 'string' ? held : held?.id;
  return typeof id === 'string' && SUBSCRIPTION_RE.test(id) ? id : '';
}

// The subscription as Stripe holds it now. With missingIsNull, a subscription that Stripe does not know is null.
async function readSubscription(d: Deps, id: string, missingIsNull = false): Promise<Subscription | null> {
  const res = await d.fetch(`${STRIPE_API}/subscriptions/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${d.env.STRIPE_SECRET_KEY}` },
  });
  if (missingIsNull && res.status === 404) return null;
  if (!res.ok) throw new Error(`the subscription could not be read (${res.status})`);
  return await res.json() as Subscription;
}

function rest(d: Deps, path: string, init: RequestInit = {}): Promise<Response> {
  const key = d.env.SUPABASE_SERVICE_ROLE_KEY;
  // A key that is a JWT goes in both headers; any other key goes in apikey only.
  const auth: Record<string, string> = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
  return d.fetch(`${d.env.SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...auth, ...(init.headers as Record<string, string>) } });
}

async function profiles(d: Deps, column: string, value: string): Promise<Profile[]> {
  const res = await rest(d, `profiles?${column}=eq.${encodeURIComponent(value)}&select=${COLUMNS}`);
  const rows = res.ok ? await res.json() : null;
  if (!Array.isArray(rows)) throw new Error(`the profile could not be read (${res.status})`);
  return rows as Profile[];
}

async function findAccount(d: Deps, sub: Subscription, customer: string): Promise<Profile | null> {
  const named = sub.metadata?.user_id ?? '';
  if (UUID_RE.test(named)) {
    const [row] = await profiles(d, 'id', named);
    if (row) return row;
  }
  if (!customer) return null;
  const rows = await profiles(d, 'stripe_customer_id', customer);
  return rows.find((r) => r.stripe_subscription_id === sub.id) ?? rows[0] ?? null;
}

async function write(d: Deps, id: string, columns: Record<string, string | null>): Promise<void> {
  const res = await rest(d, `profiles?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(columns),
  });
  if (!res.ok) throw new Error(`the profile could not be written (${res.status})`);
}

/* ---------- a lettering order's payment ---------- */

async function letteringPaid(d: Deps, session: string): Promise<void> {
  const res = await d.fetch(`${d.env.SUPABASE_URL}/functions/v1/lettering-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'paid', session }),
    signal: AbortSignal.timeout(20000),
  });
  if (res.status !== 200 && res.status !== 404) throw new Error(`lettering-order answered ${res.status}`);
}

/* ---------- the profile from the subscription ---------- */

// Writes the profile from the state `sub` is in. False when that state writes nothing.
async function writeState(d: Deps, sub: Subscription): Promise<boolean> {
  if (sub.status === 'incomplete') return false;
  const customer = (typeof sub.customer === 'string' ? sub.customer : sub.customer?.id) ?? '';
  const account = await findAccount(d, sub, customer);
  if (!account) {
    console.error('stripe-webhook: no account for subscription', sub.id);
    return false;
  }
  const saved = account.stripe_subscription_id;

  if (ON.includes(sub.status)) {
    const other = saved && saved !== sub.id ? await readSubscription(d, saved, true) : null;
    const keepSaved = !!other && ON.includes(other.status) && other.created > sub.created;
    await write(d, account.id, {
      tier: 'pro',
      subscription_status: 'active',
      ...(keepSaved ? {} : { stripe_customer_id: customer, stripe_subscription_id: sub.id }),
    });
  } else if (['past_due', 'unpaid', 'paused'].includes(sub.status)) {
    if (saved !== sub.id) return false;
    await write(d, account.id, { tier: 'free', subscription_status: 'past_due' });
  } else if (['canceled', 'incomplete_expired'].includes(sub.status)) {
    if (saved !== sub.id) return false;
    await write(d, account.id, { tier: 'free', subscription_status: 'cancelled', stripe_subscription_id: null });
  } else {
    console.error('stripe-webhook: unknown subscription status', sub.status, sub.id);
    return false;
  }
  console.log('stripe-webhook: profile', account.id, 'follows subscription', sub.id, sub.status);
  return true;
}

// Writes the profile from the subscription, and again while a read after the write shows another status.
async function follow(d: Deps, subscriptionId: string): Promise<void> {
  let sub = (await readSubscription(d, subscriptionId))!;
  for (let writes = 1; await writeState(d, sub); writes++) {
    const latest = (await readSubscription(d, subscriptionId))!;
    if (latest.status === sub.status) return;
    if (writes === MAX_WRITES) throw new Error('the subscription was still changing after the last write');
    sub = latest;
  }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const { STRIPE_WEBHOOK_SECRET: secret, STRIPE_SECRET_KEY: stripeKey } = d.env;
  if (!secret || !stripeKey) {
    console.error('stripe-webhook: STRIPE_WEBHOOK_SECRET or STRIPE_SECRET_KEY is not set');
    return new Response('Not configured', { status: 500 });
  }

  const payload = await req.text();
  if (!await signed(payload, req.headers.get('stripe-signature') ?? '', secret, (d.now ?? Date.now)())) {
    console.error('stripe-webhook: invalid signature');
    return new Response('Invalid signature', { status: 400 });
  }

  let event: { type?: unknown; data?: { object?: Record<string, any> } };
  try {
    event = JSON.parse(payload);
  } catch {
    return new Response('Invalid payload', { status: 400 });
  }

  const type = typeof event?.type === 'string' ? event.type : '';
  try {
    const object = event.data?.object ?? {};
    if (type === 'checkout.session.completed' && object.mode === 'payment' && object.metadata?.kind === 'lettering') {
      await letteringPaid(d, String(object.id));
    } else if (HANDLED.includes(type)) {
      const id = subscriptionIdOf(type, object);
      if (id) await follow(d, id);
    }
  } catch (err) {
    console.error('stripe-webhook failed:', type, (err as Error).message);
    return new Response('Handler error', { status: 500 });
  }

  return new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
