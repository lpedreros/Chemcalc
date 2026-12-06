// Fake world for the logo-import tests: Supabase Auth, PostgREST (profiles, logo_import_log), Storage, the open web and DNS. Nothing here touches a network.
// PostgREST filters are decoded exactly as the real one does (URLSearchParams, one decode) and compared as WHOLE values, so an unencoded "&" in a filter breaks here as it would live.
export const SUPA = 'https://proj.supabase.co';
export const ENV = { SUPABASE_URL: SUPA, SUPABASE_ANON_KEY: 'eyJanonKeyForTests', SUPABASE_SERVICE_ROLE_KEY: 'eyJserviceRoleKeyForTests' };
export const UID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const UID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const TOKENS = { tokA: UID_A, tokB: UID_B };
export const START = Date.parse('2026-12-06T12:00:00.000Z');

// ---------- real small image files, built from their format definitions ----------
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const le24 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const le32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const txt = (s) => [...s].map((c) => c.charCodeAt(0));
export const pad = (arr, total) => { const out = new Uint8Array(Math.max(total, arr.length)); out.set(arr); return out; };
export const png = (w = 40, h = 20, total = 200) => pad([0x89, ...txt('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...txt('IHDR'), ...be32(w), ...be32(h), 8, 6, 0, 0, 0], total);
export const gif = (w = 40, h = 20, total = 100) => pad([...txt('GIF89a'), ...le16(w), ...le16(h), 0, 0, 0], total);
export const jpeg = (w = 40, h = 20, total = 300) => pad([0xff, 0xd8, 0xff, 0xe0, ...be16(16), ...txt('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, ...be16(17), 8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1], total);
export const webpLossy = (w = 40, h = 20, total = 100) => pad([...txt('RIFF'), ...le32(total - 8), ...txt('WEBP'), ...txt('VP8 '), ...le32(total - 20), 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...le16(w & 0x3fff), ...le16(h & 0x3fff)], total);
export const webpLossless = (w = 40, h = 20, total = 100) => pad([...txt('RIFF'), ...le32(total - 8), ...txt('WEBP'), ...txt('VP8L'), ...le32(total - 20), 0x2f, ...le32(((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14))], total);
export const webpExtended = (w = 40, h = 20, total = 100) => pad([...txt('RIFF'), ...le32(total - 8), ...txt('WEBP'), ...txt('VP8X'), ...le32(10), 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)], total);
export const IMAGES = { png, gif, jpeg, webp: webpLossy, webpLossless, webpExtended };
export const enc = (s) => new TextEncoder().encode(s);

export function createWorld(opts = {}) {
  const w = { clockMs: START, calls: [], web: new Map(), dns: new Map(), objects: new Map(), log: [], timers: [], idSeq: 0, events: [], failNext: {} };
  w.profiles = new Map([
    [UID_A, { id: UID_A, tier: 'pro', subscription_status: null, biz_logo_url: '', biz_logo_copy_url: null, biz_logo_copy_source: null, biz_logo_copied_at: null }],
    [UID_B, { id: UID_B, tier: 'pro', subscription_status: null, biz_logo_url: '', biz_logo_copy_url: null, biz_logo_copy_source: null, biz_logo_copied_at: null }],
  ]);
  w.now = () => w.clockMs;
  w.advance = (ms) => { w.clockMs += ms; };
  w.setTimer = (fn, ms) => { const t = { fn, ms, cleared: false }; w.timers.push(t); return t; };
  w.clearTimer = (t) => { if (t) t.cleared = true; };
  w.fireDeadline = () => { const t = w.timers.find((x) => !x.cleared && x.ms === 10000); if (!t) throw new Error('no deadline timer is running'); t.cleared = true; t.fn(); };
  const uuid = () => `00000000-0000-4000-8000-${(++w.idSeq).toString(16).padStart(12, '0')}`;
  w.profile = (uid = UID_A) => w.profiles.get(uid);
  w.setAddress = (url, uid = UID_A) => { w.profile(uid).biz_logo_url = url; };
  w.objectsOf = (uid = UID_A) => [...w.objects.keys()].filter((k) => k.startsWith(uid + '/')).map((k) => k.slice(uid.length + 1)).sort();
  w.putObject = (uid, name, bytes = png(), ageMs = 3600000) => { w.objects.set(`${uid}/${name}`, { bytes, created_at: w.clockMs - ageMs, updated_at: w.clockMs - ageMs, mime: 'image/png' }); };

  // ---- the open web: w.site(href, spec). spec = { status, headers, body (Uint8Array), chunks (array of Uint8Array), hang: 'headers' | 'body', rejectWith } ----
  w.site = (href, spec) => { w.web.set(href, spec); return spec; };
  w.host = (host, ips) => { w.dns.set(host, ips); };
  w.resolveHost = async (host) => {
    w.events.push({ kind: 'dns', logRows: w.log.length });
    w.calls.push({ kind: 'dns', host });
    const a = w.dns.get(host);
    if (a === 'hang') return new Promise(() => {});
    if (a instanceof Error) throw a;
    return a ?? [];
  };

  // ---- parse a PostgREST query exactly (one decode) ----
  function filterRows(rows, params) {
    let out = rows;
    for (const [k, v] of params) {
      if (['select', 'order', 'limit'].includes(k)) continue;
      if (v.startsWith('eq.')) { const want = v.slice(3); out = out.filter((r) => String(r[k]) === want); }
      else if (v.startsWith('gte.')) { const want = Date.parse(v.slice(4)); out = out.filter((r) => Date.parse(r[k]) >= want); }
      else if (v.startsWith('lt.')) { const want = Date.parse(v.slice(3)); out = out.filter((r) => Date.parse(r[k]) < want); }
      else if (v.startsWith('in.(')) { const set = v.slice(4, -1).split(','); out = out.filter((r) => set.includes(String(r[k]))); }
      else throw new Error('fake PostgREST: unsupported filter ' + k + '=' + v.slice(0, 10));
    }
    return out;
  }
  const j = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  async function supabase(url, init, bodyText) {
    const u = new URL(url);
    const path = u.pathname;
    const bearer = String(new Headers(init.headers).get('authorization') || '');
    if (path === '/auth/v1/user') {
      const tok = bearer.replace(/^Bearer\s+/, '');
      if (tok === ENV.SUPABASE_ANON_KEY) return j(403, { error_code: 'bad_jwt' });
      if (tok === 'tokAnon') return j(200, { id: UID_A, is_anonymous: true });
      if (w.authDown) throw new Error('auth network down https://proj.supabase.co/auth/v1/user');
      const uid = TOKENS[tok];
      return uid ? j(200, { id: uid, is_anonymous: false }) : j(401, { msg: 'invalid JWT' });
    }
    if (path === '/rest/v1/profiles') {
      if (w.failNext.profilesRead && (init.method || 'GET') === 'GET') { w.failNext.profilesRead--; return j(500, { message: 'boom' }); }
      if (w.failNext.profilesWrite && init.method === 'PATCH') { w.failNext.profilesWrite--; return j(500, { message: 'boom' }); }
      const rows = filterRows([...w.profiles.values()], u.searchParams);
      if (init.method === 'PATCH') {
        w.events.push({ kind: 'profilePatch', query: u.search });
        const set = JSON.parse(bodyText);
        w.beforePatch?.();
        // a patch the hook asked to race: the address changed before the write
        const now = filterRows([...w.profiles.values()], u.searchParams);
        for (const r of now) Object.assign(r, set);
        return j(200, now.map((r) => ({ id: r.id })));
      }
      return j(200, rows.map((r) => ({ ...r })));
    }
    if (path === '/rest/v1/logo_import_log') {
      if (w.failNext.logInsert && init.method === 'POST') { w.failNext.logInsert--; return j(500, { message: 'boom' }); }
      if (init.method === 'POST') { const row = { id: uuid(), status: 'started', reason: null, created_at: new Date(w.clockMs).toISOString(), ...JSON.parse(bodyText) }; w.log.push(row); w.events.push({ kind: 'logInsert' }); return j(201, [{ id: row.id }]); }
      if (init.method === 'PATCH') { const rs = filterRows(w.log, u.searchParams); for (const r of rs) Object.assign(r, JSON.parse(bodyText)); return j(204, null); }
      if (init.method === 'DELETE') { const rs = filterRows(w.log, u.searchParams); w.log = w.log.filter((r) => !rs.includes(r)); return j(204, null); }
      const rs = filterRows(w.log, u.searchParams).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      const lim = Number(u.searchParams.get('limit') || 1000);
      return j(200, rs.slice(0, lim).map((r) => ({ id: r.id, status: r.status, created_at: r.created_at })));
    }
    // ---- storage ----
    if (path === '/storage/v1/object/list/business-logos') {
      if (w.failNext.storageList) { w.failNext.storageList--; return j(500, { message: 'boom' }); }
      const { prefix } = JSON.parse(bodyText);
      const names = [...w.objects.entries()].filter(([k]) => k.startsWith(prefix)).map(([k, o]) => ({ name: k.slice(prefix.length), id: 'obj', created_at: new Date(o.created_at).toISOString(), updated_at: new Date(o.updated_at).toISOString() }));
      return j(200, names);
    }
    const objPath = /^\/storage\/v1\/object\/business-logos\/(.+)$/.exec(path);
    if (objPath) {
      const key = decodeURIComponent(objPath[1]);
      if (init.method === 'POST') {
        if (w.failNext.storageUpload) { w.failNext.storageUpload--; return j(500, { message: 'boom' }); }
        const h = new Headers(init.headers);
        w.uploads = (w.uploads || []); w.uploads.push({ key, type: h.get('content-type'), upsert: h.get('x-upsert'), cache: h.get('cache-control'), size: init.body.length });
        w.objects.set(key, { bytes: init.body, created_at: w.clockMs, updated_at: w.clockMs, mime: h.get('content-type') });
        return j(200, { Key: 'business-logos/' + key });
      }
      if (init.method === 'DELETE') {
        if (w.failNext.storageDelete) { w.failNext.storageDelete--; return j(500, { message: 'boom' }); }
        w.deleted = (w.deleted || []); w.deleted.push(key);
        w.objects.delete(key);
        return j(200, { message: 'Successfully deleted' });
      }
    }
    const pub = /^\/storage\/v1\/object\/public\/business-logos\/(.+)$/.exec(path);
    if (pub) {
      const o = w.objects.get(decodeURIComponent(pub[1]));
      if (w.failNext.storageHead) { w.failNext.storageHead--; throw new Error('storage head failed https://proj.supabase.co' + path); }
      return o ? new Response(init.method === 'HEAD' ? null : o.bytes, { status: 200, headers: { 'Content-Type': o.mime } }) : j(404, { message: 'not found' });
    }
    return j(404, { message: 'fake supabase: no route ' + path });
  }

  function webResponse(spec) {
    const headers = new Headers(spec.headers || {});
    const stats = (spec.stats = spec.stats || { cancelled: false, reads: 0, bytesRead: 0 });
    const chunks = spec.chunks || [spec.body || new Uint8Array(0)];
    let i = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        if (spec.hang === 'body' && i >= 1) return new Promise(() => {});
        if (i >= chunks.length) { controller.close(); return; }
        const c = chunks[i++]; stats.reads++; stats.bytesRead += c.length; controller.enqueue(c);
      },
      cancel() { stats.cancelled = true; },
    }, new CountQueuingStrategy({ highWaterMark: 0 }));   // lazy: nothing is read until the handler reads
    return new Response(spec.status === 204 || spec.status === 304 ? null : stream, { status: spec.status ?? 200, headers });
  }

  w.fetch = async (input, init = {}) => {
    const url = String(typeof input === 'string' ? input : input.url);
    const bodyText = typeof init.body === 'string' ? init.body : null;
    w.calls.push({ kind: 'fetch', url, method: init.method || 'GET', redirect: init.redirect, headers: Object.fromEntries(new Headers(init.headers || {}).entries()), hasSignal: !!init.signal });
    for (const t of w.throwOn || []) if (t.match(url, init)) throw t.error;   // a network-level rejection whose text carries addresses and tokens
    if (url.startsWith(SUPA + '/')) {
      const r = await supabase(url, init, bodyText);
      return r;
    }
    w.events.push({ kind: 'web', url, logRows: w.log.length });
    const spec = w.web.get(url);
    if (!spec) throw new Error('fake web: no such site ' + url);
    if (spec.rejectWith) throw spec.rejectWith;
    if (spec.hang === 'headers') return new Promise(() => {});
    return webResponse(spec);
  };
  w.webCalls = () => w.calls.filter((c) => c.kind === 'fetch' && !c.url.startsWith(SUPA + '/'));
  w.dnsCalls = () => w.calls.filter((c) => c.kind === 'dns');
  w.deps = (extra = {}) => ({ env: ENV, fetch: w.fetch, resolveHost: w.resolveHost, now: w.now, setTimer: w.setTimer, clearTimer: w.clearTimer, ...extra });
  w.host('logos.example.org', ['93.184.216.34']);
  return w;
}
