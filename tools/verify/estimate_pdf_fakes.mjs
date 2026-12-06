// A fake world for the `estimate-pdf` Edge Function: Supabase Auth, PostgREST (profiles and estimate_pdf_renders), the
// Cloudflare Browser Run API, and a fake clock, all behind one fetch(). Shared by estimate_pdf_handler.test.mjs and the
// mutation script. Nothing here talks to the network. Every credential below is an obviously fake test value.
import { deflateSync } from 'node:zlib';

export const SUPABASE_URL = 'https://proj.supabase.co';
export const ANON_KEY = 'eyJhbGciOiJIUzI1NiJ9.anon-role.sig';
export const SERVICE_KEY = 'eyJhbGciOiJIUzI1NiJ9.service-role.sig';
export const CF_ACCOUNT = 'acct0123456789abcdef0123456789ab';
export const CF_TOKEN = 'cftok_FAKE_0123456789abcdefghijklmnopqrstuvwxyz';
export const ENV = { SUPABASE_URL, SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, CF_ACCOUNT_ID: CF_ACCOUNT, CF_API_TOKEN: CF_TOKEN };
export const SECRETS = [ANON_KEY, SERVICE_KEY, CF_ACCOUNT, CF_TOKEN];

export const UID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const UID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const UID_F = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
export const UID_X = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';   // stands for "everybody else" in the global-cap tests

// ---------- PDFs ----------
const enc = (s) => Buffer.from(s, 'latin1');
// A plain PDF with `pages` page objects, padded with a comment to `size` bytes (when given).
export function makePdf(pages, size = 0) {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(' ');
  let s = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages} >>\nendobj\n`;
  for (let i = 0; i < pages; i++) s += `${3 + i} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n`;
  s += 'trailer\n<< /Root 1 0 R >>\n%%EOF\n';
  let b = enc(s);
  if (size > b.length) b = Buffer.concat([b, enc('%' + 'x'.repeat(size - b.length - 2) + '\n')]);
  return new Uint8Array(b);
}
// A PDF whose page tree lives inside a compressed object stream: no "/Type /Page" is readable in the plain bytes.
export function makePdfObjStm(pages) {
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i} 0 R`).join(' ');
  const objs = [`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`, ...Array.from({ length: pages }, () => '<< /Type /Page /Parent 3 0 R >>')];
  const index = objs.map((_, i) => `${3 + i} 0`).join(' ') + ' ';
  const first = index.length;
  const body = deflateSync(Buffer.from(index + objs.join('\n'), 'latin1'));
  return new Uint8Array(Buffer.concat([enc(`%PDF-1.5\n1 0 obj\n<< /Type /Catalog /Pages 3 0 R >>\nendobj\n2 0 obj\n<< /Type /ObjStm /N ${objs.length} /First ${first} /Filter /FlateDecode /Length ${body.length} >>\nstream\n`), body, enc('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')]));
}

// ---------- the world ----------
export function createWorld() {
  const w = {
    calls: [],                  // every request the handler made: { method, url, headers, body, signal }
    sessions: new Map(),        // bearer token -> uid
    profiles: new Map(),        // uid -> { tier, subscription_status }
    rows: [],                   // estimate_pdf_renders
    clockMs: Date.UTC(2026, 11, 5, 12, 0, 0),
    sleeps: [],                 // every wait the handler asked for
    timerMode: 'idle',          // 'idle': timers never fire; 'fire': a call's abort timer fires at once (a call that never returns)
    fail: {},                   // fault injection: authThrow, profileStatus, profileThrow, profileBody, insertStatus, insertThrow, readStatus, readThrow, patchThrow
    cf: { queue: [], default: null },   // Cloudflare behaviours, consumed in order; each is a function (call) => descriptor
    idSeq: 0,
  };
  w.now = () => w.clockMs;
  w.sleep = async (ms) => { w.sleeps.push(ms); w.clockMs += ms; };
  w.timers = [];                // the duration of every abort timer the handler armed
  w.setTimer = (fn, ms) => { w.timers.push(ms); if (w.timerMode === 'fire') { w.clockMs += ms; queueMicrotask(fn); } return Symbol('timer'); };
  w.clearTimer = () => {};
  w.advance = (ms) => { w.clockMs += ms; };

  w.sessions.set('tokA', UID_A);
  w.sessions.set('tokB', UID_B);
  w.sessions.set('tokF', UID_F);
  w.profiles.set(UID_A, { tier: 'pro' });
  w.profiles.set(UID_B, { tier: 'pro' });
  w.profiles.set(UID_F, { tier: 'free', subscription_status: null });

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const uuid = () => { const n = (++w.idSeq).toString(16).padStart(12, '0'); return `00000000-0000-4000-8000-${n}`; };
  w.addRow = (r) => { const row = { id: uuid(), user_id: UID_X, view: 'summary', status: 'ok', ms: 1000, created_at: new Date(w.clockMs).toISOString(), ...r }; w.rows.push(row); return row; };

  const cfDefault = () => ({ status: 200, body: makePdf(3, 690000), headers: { 'X-Browser-Ms-Used': '1200', 'Content-Type': 'application/pdf' } });

  w.fetch = async (input, init = {}) => {
    await Promise.resolve();   // yield, so concurrent requests interleave the way they do against a real database
    const url = String(input);
    const u = new URL(url);
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const method = (init.method || 'GET').toUpperCase();
    w.calls.push({ method, url, headers, body: init.body ?? null, signal: init.signal });

    if (url.startsWith(SUPABASE_URL + '/auth/v1/user')) {
      if (w.fail.authThrow) throw new TypeError('fetch failed');
      if (w.fail.authStatus) return json(w.fail.authStatus, { id: UID_A, email: 'x@example.test', is_anonymous: false });   // an error status that still carries a plausible user
      if (w.fail.authBody !== undefined) return json(200, w.fail.authBody);
      const token = (headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (token === ANON_KEY) return json(403, { code: 403, error_code: 'bad_jwt', msg: 'invalid claim: missing sub claim' });
      const uid = w.sessions.get(token);
      if (!uid) return json(403, { code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' });
      return json(200, { id: uid, email: 'x@example.test', is_anonymous: false });
    }

    if (url.startsWith(SUPABASE_URL + '/rest/v1/profiles')) {
      if (headers.apikey !== SERVICE_KEY) return json(401, { message: 'Invalid API key' });
      if (w.fail.profileThrow) throw new TypeError('fetch failed');
      if (w.fail.profileStatus) return json(w.fail.profileStatus, [{ tier: 'pro', subscription_status: 'active' }]);   // an error status that still carries a Pro-looking row
      if (w.fail.profileBody !== undefined) return json(200, w.fail.profileBody);
      const uid = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      const row = w.profiles.get(uid);
      return json(200, row ? [{ tier: row.tier ?? null, subscription_status: row.subscription_status ?? null }] : []);
    }

    if (url.startsWith(SUPABASE_URL + '/rest/v1/estimate_pdf_renders')) {
      if (headers.apikey !== SERVICE_KEY) return json(401, { message: 'Invalid API key' });
      if (method === 'POST') {
        if (w.fail.insertThrow) throw new TypeError('fetch failed');
        if (w.fail.insertStatus) return json(w.fail.insertStatus, { message: 'boom' });
        const b = JSON.parse(init.body);
        const row = { id: uuid(), user_id: b.user_id, view: b.view, status: b.status ?? 'started', ms: null, created_at: new Date(w.clockMs).toISOString() };
        if (!['summary', 'itemized', 'internal'].includes(row.view) || !['started', 'ok', 'failed', 'limited', 'busy'].includes(row.status)) return json(400, { message: 'check constraint' });
        w.rows.push(row);
        return json(201, [{ id: row.id }]);
      }
      if (method === 'GET') {
        if (w.fail.readThrow) throw new TypeError('fetch failed');
        if (w.fail.readStatus) return json(w.fail.readStatus, { message: 'boom' });
        let rows = w.rows.slice();
        const p = u.searchParams;
        const eq = (k) => (p.get(k) || '').replace(/^eq\./, '');
        if (p.get('user_id')) rows = rows.filter((r) => r.user_id === eq('user_id'));
        if (p.get('created_at')) { const m = /^gte\.(.+)$/.exec(p.get('created_at')); if (m) rows = rows.filter((r) => Date.parse(r.created_at) >= Date.parse(m[1])); }
        if (p.get('status')) { const m = /^in\.\((.*)\)$/.exec(p.get('status')); if (m) rows = rows.filter((r) => m[1].split(',').includes(r.status)); }
        if (p.get('order') === 'created_at.desc') rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        if (p.get('limit')) rows = rows.slice(0, Number(p.get('limit')));
        const cols = (p.get('select') || '*').split(',');
        return json(200, rows.map((r) => (cols[0] === '*' ? r : Object.fromEntries(cols.map((c) => [c, r[c] ?? null])))));
      }
      if (method === 'PATCH') {
        if (w.fail.patchThrow) throw new TypeError('fetch failed');
        const id = (u.searchParams.get('id') || '').replace(/^eq\./, '');
        const row = w.rows.find((r) => r.id === id);
        if (row) Object.assign(row, JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      if (method === 'DELETE') {
        if (w.fail.deleteThrow) throw new TypeError('fetch failed');
        const m = /^lt\.(.+)$/.exec(u.searchParams.get('created_at') || '');
        if (m) w.rows = w.rows.filter((r) => !(Date.parse(r.created_at) < Date.parse(m[1])));
        return new Response(null, { status: 204 });
      }
    }

    if (u.hostname === 'api.cloudflare.com') {
      const call = { url, headers, body: init.body, json: (() => { try { return JSON.parse(init.body); } catch { return null; } })(), signal: init.signal };
      w.cf.calls = w.cf.calls || [];
      w.cf.calls.push(call);
      const behave = w.cf.queue.shift() || w.cf.default || cfDefault;
      const d = typeof behave === 'function' ? behave(call, w) : behave;
      if (d.advance) w.clockMs += d.advance;
      if (d.throw) throw d.throw;
      if (d.hang) return new Promise((_, rej) => { const abort = () => rej(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })); if (init.signal?.aborted) abort(); else init.signal?.addEventListener('abort', abort); });
      return new Response(d.body ?? null, { status: d.status ?? 200, headers: d.headers ?? {} });
    }
    return new Response('fake world: unrouted ' + method + ' ' + url, { status: 599 });
  };
  w.cfCalls = () => (w.cf.calls || []).length;
  return w;
}
