// Fake world for supabase/functions/send-feedback/handler.ts: stand-ins for Supabase Auth, PostgREST (the feedback_send_log
// table) and Resend. Every outgoing request is recorded. Any other request throws. No network, no real keys.
export const SUPABASE_URL = 'https://proj.supabase.co';
export const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiJ9.service-role.sig';
export const ANON_KEY = 'eyJhbGciOiJIUzI1NiJ9.anon-key.signature';
export const RESEND_KEY = 're_test_key_123';
export const ENV = { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, RESEND_API_KEY: RESEND_KEY };
export const NOW = Date.parse('2026-01-15T12:00:00.000Z');
export const HOUR = 3600 * 1000;

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// tokenFor(id) is the access token of a signed-in account with that id and a confirmed address. w.tokens maps any other
// token to a fixture ({ status } for an error answer, or { user } for a 200 body).
export const tokenFor = (id) => 'tok.' + Buffer.from(String(id)).toString('hex') + '.signature00000';
const idOfToken = (t) => { const m = /^tok\.([0-9a-f]+)\.signature00000$/.exec(t); return m ? Buffer.from(m[1], 'hex').toString() : null; };
export const confirmedUser = (id, over = {}) => ({ id, email: `${id}@example.com`, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false, ...over });

const json = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export function createWorld() {
  const w = {
    rows: [],          // feedback_send_log rows: { id, created_at(ISO), account_hash }
    calls: [],         // database and Resend requests: { method, url, headers, body }
    authCalls: [],     // requests to /auth/v1/user
    tokens: {},        // token -> { status } | { user }
    latency: false,    // true: every request yields 1-5 ms first, and parallel requests interleave
    fail: {},
    seed(accountHash, ageMs, n = 1) {
      for (let i = 0; i < n; i++) w.rows.push({ id: 'seed' + w.rows.length, created_at: new Date(NOW - ageMs).toISOString(), account_hash: accountHash });
    },
    async fetch(input, init = {}) {
      if (w.latency) await new Promise((r) => setTimeout(r, 1 + Math.random() * 4));
      const url = String(input);
      const method = init.method || 'GET';
      const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
      if (url === SUPABASE_URL + '/auth/v1/user') {
        w.authCalls.push({ url, method, headers });
        if (w.fail.authThrows) throw new TypeError('network down');
        if (w.fail.authTimeout) throw new DOMException('The operation timed out.', 'TimeoutError');
        if (w.fail.authStatus) return json(w.fail.authStatus, { msg: 'auth says no' });
        if (w.fail.authBadJson) return new Response('not json', { status: 200 });
        if (method !== 'GET' || headers.apikey !== SERVICE_KEY) return json(401, { msg: 'bad apikey' });
        const token = /^Bearer (.*)$/.exec(headers.authorization || '')?.[1] ?? '';
        const fx = w.tokens[token];
        if (fx) return fx.user !== undefined ? json(200, fx.user) : json(fx.status, { msg: 'no' });
        const id = idOfToken(token);
        return id === null ? json(403, { msg: 'invalid JWT' }) : json(200, confirmedUser(id));
      }
      const body = init.body === undefined ? undefined : JSON.parse(String(init.body));
      w.calls.push({ method, url, headers, body });
      const u = new URL(url);

      if (u.origin === SUPABASE_URL && u.pathname === '/rest/v1/feedback_send_log') {
        const p = u.searchParams;
        if (method === 'GET') {
          if (w.fail.countThrows) throw new TypeError('network down');
          if (w.fail.countStatus) return json(w.fail.countStatus, { message: 'boom' });
          const since = p.get('created_at').replace(/^gte\./, '');
          const f = p.get('account_hash');
          const match = (r) => f === 'is.null' ? r.account_hash === null : f === 'not.is.null' ? r.account_hash !== null : r.account_hash === f.replace(/^eq\./, '');
          const n = w.rows.filter((r) => r.created_at >= since && match(r)).length;
          return json(200, [], w.fail.noContentRange ? {} : { 'Content-Range': n ? `0-0/${n}` : '*/0' });
        }
        if (method === 'POST') {
          if (w.fail.insertThrows) throw new TypeError('network down');
          if (w.fail.insertStatus) return json(w.fail.insertStatus, { message: 'boom' });
          w.rows.push({ created_at: new Date(NOW).toISOString(), ...body });
          return new Response(null, { status: 201 });
        }
        if (method === 'DELETE') {
          const own = p.get('id');
          if (own) {
            if (w.fail.deleteThrows) throw new TypeError('network down');
            w.rows = w.rows.filter((r) => r.id !== own.replace(/^eq\./, ''));
          } else {
            if (w.fail.pruneThrows) throw new TypeError('network down');
            const before = p.get('created_at').replace(/^lt\./, '');
            w.rows = w.rows.filter((r) => r.created_at >= before);
          }
          return new Response(null, { status: 204 });
        }
      }
      if (url === 'https://api.resend.com/emails') {
        if (w.fail.resendThrows) throw new TypeError('network down');
        if (w.fail.resendTimeout) throw new DOMException('The operation timed out.', 'TimeoutError');
        if (w.fail.resendStatus) return json(w.fail.resendStatus, { message: 'resend says: ' + RESEND_KEY });
        return json(200, { id: 'em_1' });
      }
      throw new Error('fake world: unexpected request ' + method + ' ' + url);
    },
  };
  w.fetch = w.fetch.bind(w);
  return w;
}

export const resendCalls = (w) => w.calls.filter((c) => c.url === 'https://api.resend.com/emails');
export const logWrites = (w) => w.calls.filter((c) => c.method === 'POST' && c.url.includes('/rest/v1/'));
