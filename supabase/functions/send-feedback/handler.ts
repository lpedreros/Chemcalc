/* ============================================================
   send-feedback/handler.ts: request handling for the `send-feedback` Edge Function

   The calculators' feedback form posts { calculatorName, feedbackType, description, browserInfo, replyEmail, sourceUrl }
   here. The function checks every field, counts the request against the daily limits in public.feedback_send_log, and
   emails the feedback to info@thinkandengage.com through Resend.

   Limits, each over any rolling 24 hours: 5 emails from visitors without an account (all of them together), 3 per
   signed-in account, 10 from all signed-in accounts together. Over a limit: 429 and no email.

   A caller is signed in when Supabase Auth accepts the token and the account has a confirmed, non-anonymous address.
   Every other caller, one whose sign-in cannot be checked included, counts as a visitor without an account.

   Each request writes its own log row first and counts after, with its own row in the count. The row is deleted when the
   request is refused or Resend rejects the email, and stays when Resend gives no answer. A row holds a time and, for a
   signed-in caller, a SHA-256 hash of the account id. Rows older than 30 days are deleted. A log that cannot be written
   or read gives 503 and no email.

   No imports: the file runs unchanged under Node for the tests (fetch, the environment and the clock are passed in).
   ============================================================ */

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  RESEND_API_KEY: string;
}

export interface Deps {
  env: Env;
  fetch: typeof fetch;
  now?: () => number;
}

export const ALLOWED_ORIGINS = ['https://chemcalc.co', 'https://www.chemcalc.co', 'https://testing.chemcalc.co'];
export const LIMITS = { visitors: 5, account: 3, accounts: 10 };
// Holds a 3,000-character description in any alphabet (up to 3 bytes a character) beside the other fields.
export const MAX_BODY_BYTES = 12 * 1024;
export const MAX_DESCRIPTION = 3000;
export const FEEDBACK_TYPES = ['', 'Bug Report', 'Feature Request', 'Other'];
const MAX_NAME = 100;
const MAX_BROWSER_INFO = 300;
const MAX_EMAIL = 254;
const MAX_SOURCE_URL = 2000;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const TABLE = 'feedback_send_log';
const SITE_HOSTS = ['chemcalc.co', 'www.chemcalc.co', 'testing.chemcalc.co'];
const FROM = 'ChemCalc Feedback <chemcalc-results@thinkandengage.com>';
const TO = 'info@thinkandengage.com';

class HttpError extends Error {
  status: number;
  keepSlot: boolean;   // true: Resend gave no answer, and this request's log row stays
  constructor(status: number, message: string, keepSlot = false) { super(message); this.status = status; this.keepSlot = keepSlot; }
}
const INVALID = () => new HttpError(400, 'Invalid request');
const TOO_MANY = () => new HttpError(429, 'Too many requests');
const UNAVAILABLE = () => new HttpError(503, 'Service unavailable');

/* ---------- small helpers ---------- */

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '7200',
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function reply(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- input ---------- */

// Line breaks and other control characters.
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/;
// One plain address: no spaces, quotes, angle brackets, commas or semicolons, and a domain with a dot.
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export interface Feedback {
  calculatorName: string;
  feedbackType: string;
  description: string;
  browserInfo: string;
  replyEmail: string;
  sourceUrl: string;
}

// The address when it is an https page of this site, otherwise ''.
export function safeSourceUrl(src: unknown): string {
  if (typeof src !== 'string' || src.length > MAX_SOURCE_URL) return '';
  try {
    const u = new URL(src);
    return u.protocol === 'https:' && !u.username && !u.password && SITE_HOSTS.includes(u.hostname) ? u.href : '';
  } catch {
    return '';
  }
}

export function validate(body: unknown): Feedback {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw INVALID();
  const b = body as Record<string, unknown>;

  const name = b.calculatorName;
  if (typeof name !== 'string' || CONTROL_RE.test(name) || !name.trim() || name.trim().length > MAX_NAME) throw INVALID();
  const type = b.feedbackType ?? '';
  if (typeof type !== 'string' || !FEEDBACK_TYPES.includes(type)) throw INVALID();
  const description = typeof b.description === 'string' ? b.description.trim() : '';
  if (!description || description.length > MAX_DESCRIPTION) throw INVALID();
  const browser = b.browserInfo ?? '';
  if (typeof browser !== 'string') throw INVALID();
  const replyEmail = b.replyEmail ?? '';
  if (typeof replyEmail !== 'string' || (replyEmail !== '' && (replyEmail.length > MAX_EMAIL || !EMAIL_RE.test(replyEmail)))) throw INVALID();

  return {
    calculatorName: name.trim(),
    feedbackType: type,
    description,
    browserInfo: browser.slice(0, MAX_BROWSER_INFO),
    replyEmail,
    sourceUrl: safeSourceUrl(b.sourceUrl),
  };
}

async function readJson(req: Request): Promise<unknown> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) throw INVALID();
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) throw INVALID();
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw INVALID(); }
}

/* ---------- who is calling ---------- */

// The SHA-256 of the caller's account id, or null for a visitor without an account. Never logs the token or the address.
async function accountHash(d: Deps, req: Request): Promise<string | null> {
  const m = /^Bearer ([A-Za-z0-9._~+\/=-]{20,4096})$/.exec((req.headers.get('Authorization') ?? '').trim());
  if (!m) return null;
  let u: Record<string, unknown> | null;
  try {
    const res = await d.fetch(d.env.SUPABASE_URL + '/auth/v1/user', { method: 'GET', headers: { apikey: d.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + m[1] }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) console.warn('send-feedback: sign-in check status', res.status);
      return null;
    }
    u = await res.json();
  } catch (e) {
    console.warn('send-feedback: sign-in check failed:', (e as Error).name);
    return null;
  }
  if (!u || typeof u.id !== 'string' || !u.id) return null;
  if (typeof u.email !== 'string' || !u.email || typeof u.email_confirmed_at !== 'string' || !u.email_confirmed_at || u.is_anonymous === true) return null;
  return sha256Hex(u.id);
}

/* ---------- the send log (Supabase REST, service role) ---------- */

function rest(d: Deps, path: string, init: RequestInit = {}): Promise<Response> {
  const key = d.env.SUPABASE_SERVICE_ROLE_KEY;
  // Legacy keys are JWTs and go in both headers; the newer sb_secret_ keys are not JWTs and go in apikey only.
  const auth: Record<string, string> = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
  return d.fetch(`${d.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(8000),
  });
}

// Rows since `sinceIso` that match `filter`. Fails closed: any problem is a 503.
async function countSince(d: Deps, filter: string, sinceIso: string): Promise<number> {
  let res: Response;
  try {
    res = await rest(d, `${TABLE}?select=id&${filter}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=1`, { method: 'GET', headers: { Prefer: 'count=exact' } });
  } catch (e) {
    console.error('send-feedback: limit check failed:', (e as Error).name);
    throw UNAVAILABLE();
  }
  if (!res.ok) {
    console.error('send-feedback: limit check status', res.status);
    throw UNAVAILABLE();
  }
  const m = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
  if (!m) {
    console.error('send-feedback: limit check gave no count');
    throw UNAVAILABLE();
  }
  return parseInt(m[1], 10);
}

async function writeRow(d: Deps, id: string, account: string | null): Promise<void> {
  let res: Response;
  try {
    res = await rest(d, TABLE, { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id, account_hash: account }) });
  } catch (e) {
    console.error('send-feedback: log write failed:', (e as Error).name);
    throw UNAVAILABLE();
  }
  if (!res.ok) {
    console.error('send-feedback: log write status', res.status);
    throw UNAVAILABLE();
  }
}

// Best effort: gives this request's slot back. A row that cannot be deleted stays and uses up one slot.
async function removeRow(d: Deps, id: string): Promise<void> {
  try {
    const res = await rest(d, `${TABLE}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (!res.ok) console.warn('send-feedback: could not remove log row, status', res.status);
  } catch (e) {
    console.warn('send-feedback: could not remove log row:', (e as Error).name);
  }
}

// Best effort: deletes log rows older than 30 days. Never changes the response.
async function pruneOldRows(d: Deps, nowMs: number): Promise<void> {
  try {
    const res = await rest(d, `${TABLE}?created_at=lt.${encodeURIComponent(new Date(nowMs - RETENTION_MS).toISOString())}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (!res.ok) console.warn('send-feedback: prune status', res.status);
  } catch (e) {
    console.warn('send-feedback: prune failed:', (e as Error).name);
  }
}

/* ---------- the email ---------- */

function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildEmailHtml(f: Feedback): string {
  const { calculatorName, feedbackType, description, browserInfo, replyEmail, sourceUrl } = f;
  return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#2c3e50;">
      <h2 style="color:#2c3e50;">Calculator Feedback: ${escapeHtml(calculatorName)}</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
        <tr><td style="padding:6px 0;font-weight:700;width:140px;">Type</td><td style="padding:6px 0;">${escapeHtml(feedbackType || 'Not specified')}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Calculator</td><td style="padding:6px 0;">${escapeHtml(calculatorName)}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Page</td><td style="padding:6px 0;">${escapeHtml(sourceUrl || 'Not provided')}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Browser/OS</td><td style="padding:6px 0;">${escapeHtml(browserInfo || 'Not provided')}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Reply to</td><td style="padding:6px 0;">${replyEmail ? escapeHtml(replyEmail) : 'Not provided'}</td></tr>
      </table>
      <div style="background:#f8f9fa;padding:16px 18px;border-radius:5px;white-space:pre-wrap;">${escapeHtml(description)}</div>
      <p style="font-size:12px;color:#7f8c8d;margin-top:30px;">
        Sent from the ${escapeHtml(calculatorName)} feedback form on chemcalc.co.
      </p>
    </div>
  `
}

async function sendWithResend(d: Deps, f: Feedback): Promise<void> {
  let res: Response;
  try {
    res = await d.fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${d.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [TO], reply_to: f.replyEmail || undefined, subject: `Calculator Feedback: ${f.calculatorName}`, html: buildEmailHtml(f) }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    // Timeout or network failure: the email may have been sent, and this request keeps its slot.
    console.error('send-feedback: resend unreachable:', (e as Error).name);
    throw new HttpError(502, 'Email service unavailable', true);
  }
  if (!res.ok) {
    console.error('send-feedback: resend status', res.status);   // Resend's answer is never logged or returned
    throw new HttpError(502, 'Email service unavailable');
  }
}

/* ---------- entry ---------- */

export async function handle(req: Request, d: Deps): Promise<Response> {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' }, cors);

  try {
    if (!d.env.SUPABASE_URL || !d.env.SUPABASE_SERVICE_ROLE_KEY || !d.env.RESEND_API_KEY) {
      console.error('send-feedback: missing configuration');
      throw UNAVAILABLE();
    }

    // A request with bad input is refused before anything is looked up, logged or sent.
    const feedback = validate(await readJson(req));
    const account = await accountHash(d, req);
    const now = (d.now ?? Date.now)();
    const sinceIso = new Date(now - WINDOW_MS).toISOString();

    // Write first, count second: this request's own row is part of every count below.
    const id = crypto.randomUUID();
    await writeRow(d, id, account);
    try {
      if (account === null) {
        if ((await countSince(d, 'account_hash=is.null', sinceIso)) > LIMITS.visitors) { console.warn('send-feedback: visitor limit'); throw TOO_MANY(); }
      } else {
        if ((await countSince(d, `account_hash=eq.${account}`, sinceIso)) > LIMITS.account) { console.warn('send-feedback: account limit', account.slice(0, 8)); throw TOO_MANY(); }
        if ((await countSince(d, 'account_hash=not.is.null', sinceIso)) > LIMITS.accounts) { console.warn('send-feedback: limit for all accounts'); throw TOO_MANY(); }
      }
      await sendWithResend(d, feedback);
    } catch (e) {
      if (!(e instanceof HttpError && e.keepSlot)) await removeRow(d, id);
      throw e;
    }

    await pruneOldRows(d, now);
    return reply(200, { success: true, message: 'Feedback sent successfully' }, cors);
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: e.message }, cors);
    console.error('send-feedback: unexpected error:', (e as Error)?.name);
    return reply(503, { error: 'Service unavailable' }, cors);
  }
}
