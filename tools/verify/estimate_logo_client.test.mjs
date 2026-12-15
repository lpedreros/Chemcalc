// Tests of the browser side of the logo copy (Part B): testing/estimate.js, testing/trello.js (catch-up) and testing/auth.js (profile read).   node --test tools/verify/estimate_logo_client.test.mjs
// The REAL source runs in a vm context against fakes (a fake document, a fake Supabase client that records every call). No browser, no network.
// The shrink (canvas) needs a real browser: estimate_snapshot_browser_check.py `shrink`.
// LOGO_ESTIMATE_JS / LOGO_TRELLO_JS / LOGO_AUTH_JS = a mutated copy of the file to run instead (the mutation script sets them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('../../', import.meta.url);
const read = (f) => readFileSync(new URL('testing/' + f, ROOT), 'utf8');
const slice = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, `section ${from} .. ${to}`); return src.slice(a, b); };
const EST_SRC = process.env.LOGO_ESTIMATE_JS ? readFileSync(process.env.LOGO_ESTIMATE_JS, 'utf8') : read('estimate.js');
const TRELLO_SRC = process.env.LOGO_TRELLO_JS ? readFileSync(process.env.LOGO_TRELLO_JS, 'utf8') : read('trello.js');
const AUTH_SRC = process.env.LOGO_AUTH_JS ? readFileSync(process.env.LOGO_AUTH_JS, 'utf8') : read('auth.js');
const ESTIMATE_PART = slice(EST_SRC, '/* -- Business Info (Pro)', '/* -- Phone auto-formatter');
const TRELLO_PART = (() => { const a = TRELLO_SRC.indexOf('var _logoCatchUpTried'); const end = TRELLO_SRC.indexOf('SERVER-MADE PDF (Stage 3)'); assert.ok(a > 0 && end > a); return TRELLO_SRC.slice(a, TRELLO_SRC.lastIndexOf('/* ===', end)); })();
const AUTH_PART = slice(AUTH_SRC, 'const PROFILE_COLUMNS', '/* ── Apply UI');

const NOW = Date.parse('2026-12-06T12:00:00.000Z');
const DAY = 86400000;
const ADDR = 'https://logos.example.org/a/logo.png';
const COPY = 'https://proj.supabase.co/storage/v1/object/public/business-logos/u1/logo-0123456789abcdef.png';
const iso = (ms) => new Date(ms).toISOString();

function el(id) {
  return { id, value: '', textContent: '', style: {}, disabled: false, attrs: {}, src: undefined, classList: { toggle() {} },
    setAttribute(n, v) { this.attrs[n] = v; }, getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
    removeAttribute(n) { delete this.attrs[n]; if (n === 'src') this.src = undefined; } };
}

// a fresh world: one vm context holding the real code from the files and every fake
function world({ pro = true, profile = {}, user = { id: 'u1' } } = {}) {
  const w = { els: new Map(), events: [], invokes: [], status: [], alerts: [], confirms: [], saves: [] };
  const get = (id) => { if (!w.els.has(id)) w.els.set(id, el(id)); return w.els.get(id); };
  w.el = get;
  w.profile = { id: 'u1', tier: pro ? 'pro' : 'free', biz_name: 'Acme', biz_logo_url: ADDR, biz_logo_copy_url: null, biz_logo_copy_source: null, biz_logo_copied_at: null, ...profile };
  const ctx = { console: { log() {}, warn() {}, error() {} }, AbortController, setTimeout, clearTimeout, Date, Promise, JSON, String, Number, isFinite, Object, Array, Math, document: { getElementById: get } };
  ctx.window = ctx; ctx.localStorage = { setItem() {}, getItem() { return null; } };
  ctx.isPro = () => pro; ctx.getUser = () => user; ctx.getProfile = () => w.profile;
  ctx.getEstDate = () => ''; ctx.trelloCollectSettings = () => ({}); ctx.trelloInit = () => {};
  ctx.setSaveStatus = (e, kind, msg, ms) => { w.status.push([kind, msg, ms]); };
  w.updateAnswer = () => ({ error: null });
  w.invokeImpl = async () => ({ data: { ok: true, status: 'copied', copyUrl: COPY, source: w.profile.biz_logo_url }, error: null });
  ctx._sb = {
    from: () => ({ update: (u) => ({ eq: async () => { w.events.push('profile-save'); w.saves.push(u); return w.updateAnswer(u); } }) }),
    functions: { invoke: (name, opts) => { w.events.push('logo'); w.invokes.push({ name, opts }); return w.invokeImpl(name, opts); } },
  };
  vm.createContext(ctx); w.ctx = ctx;
  vm.runInContext(ESTIMATE_PART, ctx);
  for (const id of ['bizName', 'bizTagline', 'bizPhone', 'bizEmail', 'bizWebsite', 'bizAddress', 'bizPrefix', 'bizLogoUrl', 'bizCustomTerms', 'estimateNumber']) get(id);
  get('bizLogoUrl').value = w.profile.biz_logo_url; get('bizName').value = 'Acme';
  w.saveBtn = el('save'); ctx.document.querySelector = () => w.saveBtn;
  w.run = (code) => vm.runInContext(code, ctx);
  return w;
}
const lastStatus = (w) => w.status[w.status.length - 1];
const gate = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };
const errBody = (status, body) => ({ data: null, error: { context: { status, json: async () => { if (body === undefined) throw new Error('no json'); return body; } } } });
const GENERIC = 'ChemCalc could not copy the logo right now';
const pad = (n) => 'https://a.example.org/' + 'a'.repeat(n - 'https://a.example.org/'.length);

/* ---------------- T1 loadBusinessInfo ---------------- */
test('T1 loadBusinessInfo: the copy is drawn only while it was made from the saved address; the form keeps the pasted address', () => {
  let w = world({ profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(NOW) } });
  let b = w.run('loadBusinessInfo()'); assert.equal(b.logoSrc, COPY); assert.equal(b.logoUrl, ADDR);
  w = world({ profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: 'https://old.example.org/x.png' } });
  b = w.run('loadBusinessInfo()'); assert.equal(b.logoSrc, ADDR, 'source differs: the pasted address'); assert.equal(b.logoUrl, ADDR);
  w = world(); b = w.run('loadBusinessInfo()'); assert.equal(b.logoSrc, ADDR); assert.equal(b.logoUrl, ADDR);
  w = world({ profile: { biz_logo_url: '', biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR } });
  b = w.run('loadBusinessInfo()'); assert.equal(b.logoSrc, '', 'copy set but the address is now empty: nothing to draw'); assert.equal(b.logoUrl, '');
  w = world({ profile: { biz_name: '', biz_custom_terms: '' } }); assert.equal(w.run('loadBusinessInfo()'), null, 'no business info');
});
test('T1 the Business Info form receives the pasted address, never the copy', () => {
  const w = world({ profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(NOW) } });
  w.run('populateBizInfoModal()'); assert.equal(w.el('bizLogoUrl').value, ADDR);
});
test('T7 populatePrintHeader draws the copy for Pro, the pasted address when the copy is not current, and nothing for no address or a Free user', () => {
  let w = world({ profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(NOW) } });
  w.run('populatePrintHeader()'); assert.equal(w.el('printLogoImg').src, COPY);
  w = world({ profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: 'https://other.example.org/z.png' } });
  w.run('populatePrintHeader()'); assert.equal(w.el('printLogoImg').src, ADDR);
  w = world({ profile: { biz_logo_url: '' } }); w.el('printLogoImg').src = 'stale'; w.run('populatePrintHeader()'); assert.equal(w.el('printLogoImg').src, undefined);
  w = world({ pro: false, profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR } }); w.run('populatePrintHeader()'); assert.equal(w.el('printLogoImg').src, undefined, 'a Free user draws no logo');
});

/* ---------------- T2 logoCopyNeeded and logoAddressUsable ---------------- */
test('T2 logoAddressUsable: https only, at most 2000 characters of the raw string, any case', () => {
  const w = world(); const u = (s) => w.run(`logoAddressUsable(${JSON.stringify(s)})`);
  assert.equal(u('https://a.example.org/x.png'), true); assert.equal(u('HTTPS://A.EXAMPLE.ORG/x.png'), true); assert.equal(u('  https://a.example.org/x.png  '), true, 'trimmed for the scheme');
  assert.equal(u('http://a.example.org/x.png'), false); assert.equal(u('ftp://a.example.org/x.png'), false); assert.equal(u('a.example.org/x.png'), false); assert.equal(u(''), false);
  assert.equal(u(pad(2000)), true); assert.equal(u(pad(2001)), false);
  assert.equal(u(' ' + pad(2000)), false, 'the RAW length counts: a leading space makes 2001');
  assert.equal(w.run('logoAddressUsable(null)'), false); assert.equal(w.run('logoAddressUsable(undefined)'), false);
});
test('T2 logoCopyNeeded: the table', () => {
  const need = (pro, p, now = NOW) => world({ pro, profile: p }).run(`logoCopyNeeded(getProfile(), ${now})`);
  const fresh = { biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(NOW - 5 * DAY) };
  assert.equal(need(true, {}), 'make', 'Pro, no copy');
  assert.equal(need(true, fresh), 'none', 'Pro, current fresh copy');
  assert.equal(need(false, {}), 'none', 'Free, no copy'); assert.equal(need(false, fresh), 'none'); assert.equal(need(false, { biz_logo_url: '', biz_logo_copy_url: COPY }), 'none', 'Free is none even when a copy is left');
  assert.equal(need(true, { ...fresh, biz_logo_copied_at: iso(NOW - (30 * DAY - 3600000)) }), 'none', '29 days 23 hours');
  assert.equal(need(true, { ...fresh, biz_logo_copied_at: iso(NOW - (30 * DAY - 1000)) }), 'none', '1 second inside 30 days');
  assert.equal(need(true, { ...fresh, biz_logo_copied_at: iso(NOW - (30 * DAY + 60000)) }), 'make', '30 days and 1 minute');
  assert.equal(need(true, { ...fresh, biz_logo_copied_at: iso(NOW - 30 * DAY) }), 'make', 'exactly 30 days is stale (the server refetches at 30 days)');
  assert.equal(need(true, { ...fresh, biz_logo_copy_source: 'https://other.example.org/a.png' }), 'make', 'same copy, different source');
  assert.equal(need(true, { ...fresh, biz_logo_url: ADDR + ' ' }), 'make', 'the RAW string must match: a trailing space is a different address');
  assert.equal(need(true, { ...fresh, biz_logo_copied_at: null }), 'make'); assert.equal(need(true, { ...fresh, biz_logo_copied_at: 'garbage' }), 'make');
  assert.equal(need(true, { biz_logo_url: '', biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR }), 'clear'); assert.equal(need(true, { biz_logo_url: '   ', biz_logo_copy_url: COPY }), 'clear');
  assert.equal(need(true, { biz_logo_url: '' }), 'none'); assert.equal(need(true, { biz_logo_url: null }), 'none');
  assert.equal(need(true, { biz_logo_url: 'http://logos.example.org/a.png' }), 'none', 'http is never sent');
  assert.equal(need(true, { biz_logo_url: pad(2000) }), 'make'); assert.equal(need(true, { biz_logo_url: pad(2001) }), 'none');
  assert.equal(need(true, { biz_logo_url: 'HTTPS://LOGOS.EXAMPLE.ORG/A.PNG' }), 'make');
  assert.equal(world().run('LOGO_COPY_REFRESH_DAYS'), 30);
  assert.equal(world().run('logoCopyNeeded(null, 1)'), 'none');
});

/* ---------------- T3 logoImportCopy ---------------- */
test('T3 success: one call with an EMPTY body and a signal; the live profile is updated and the header redrawn with the copy', async () => {
  const w = world(); w.run('populatePrintHeader()'); assert.equal(w.el('printLogoImg').src, ADDR);
  const r = await w.run('logoImportCopy(25000)');
  assert.deepEqual({ ok: r.ok, status: r.status, copyUrl: r.copyUrl, source: r.source }, { ok: true, status: 'copied', copyUrl: COPY, source: ADDR });
  assert.equal(w.invokes.length, 1); assert.equal(w.invokes[0].name, 'logo-import'); assert.equal(Object.keys(w.invokes[0].opts.body).length, 0, 'an empty body'); assert.ok(w.invokes[0].opts.signal instanceof AbortSignal);
  assert.equal(w.profile.biz_logo_copy_url, COPY); assert.equal(w.profile.biz_logo_copy_source, ADDR); assert.ok(Math.abs(Date.parse(w.profile.biz_logo_copied_at) - Date.now()) < 5000);
  assert.equal(w.el('printLogoImg').src, COPY, 'populatePrintHeader ran');
  assert.equal(w.run('window.logoImportCopy === logoImportCopy'), true);
});
test('T3 "unchanged" is applied like a copy; "removed" and "none" clear the three columns', async () => {
  let w = world(); w.invokeImpl = async () => ({ data: { ok: true, status: 'unchanged', copyUrl: COPY, source: ADDR }, error: null });
  assert.equal((await w.run('logoImportCopy(1000)')).status, 'unchanged'); assert.equal(w.profile.biz_logo_copy_url, COPY);
  for (const status of ['removed', 'none']) {
    w = world({ profile: { biz_logo_url: '', biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(NOW) } });
    w.invokeImpl = async () => ({ data: { ok: true, status, copyUrl: null, source: null }, error: null });
    const r = await w.run('logoImportCopy(1000)'); assert.equal(r.ok, true);
    assert.deepEqual([w.profile.biz_logo_copy_url, w.profile.biz_logo_copy_source, w.profile.biz_logo_copied_at], [null, null, null]);
  }
});
test('T3 a late answer for an address the user has since changed is ignored (copy, and remove)', async () => {
  let w = world(); const g = gate(); w.invokeImpl = async () => { await g.p; return { data: { ok: true, status: 'copied', copyUrl: COPY, source: ADDR }, error: null }; };
  const pr = w.run('logoImportCopy(25000)'); w.profile.biz_logo_url = 'https://new.example.org/b.png'; g.go();
  const r = await pr; assert.deepEqual({ ok: r.ok, reason: r.reason }, { ok: false, reason: 'the address changed while it was being copied' });
  assert.equal(w.profile.biz_logo_copy_url, null, 'nothing applied');
  w = world({ profile: { biz_logo_url: '', biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR } }); const g2 = gate();
  w.invokeImpl = async () => { await g2.p; return { data: { ok: true, status: 'removed', copyUrl: null, source: null }, error: null }; };
  const p2 = w.run('logoImportCopy(25000)'); w.profile.biz_logo_url = ADDR; g2.go();
  const r2 = await p2; assert.equal(r2.ok, false); assert.equal(w.profile.biz_logo_copy_url, COPY, 'the copy stays: the user has typed an address again');
});
test('T3 timeout: abort gives "it took too long", whether the call rejects or answers with an error', async () => {
  let w = world(); w.invokeImpl = (n, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))));
  assert.equal((await w.run('logoImportCopy(20)')).reason, 'it took too long');
  w = world(); w.invokeImpl = (n, o) => new Promise((res) => o.signal.addEventListener('abort', () => res({ data: null, error: { name: 'FunctionsFetchError', context: undefined } })));
  assert.equal((await w.run('logoImportCopy(20)')).reason, 'it took too long');
});
test('T3 the timeout is the one given: 25000 for Save, 15000 for the catch-up', async () => {
  const w = world(); const calls = [];
  w.ctx.setTimeout = (fn, ms) => { calls.push(ms); return setTimeout(fn, 1); };
  await w.run('logoImportCopy(25000)'); await w.run('logoImportCopy(15000)');
  assert.deepEqual(calls, [25000, 15000]);
});
test('T3 errors: no body gives the generic phrase; the function\'s own sentence is cleaned; a gateway-shaped body never supplies text', async () => {
  const reason = async (answer) => { const w = world(); w.invokeImpl = async () => answer; const r = await w.run('logoImportCopy(1000)'); assert.equal(r.ok, false); return r.reason; };
  assert.equal(await reason(errBody(401)), GENERIC, 'a gateway 401 with no body');
  assert.equal(await reason(errBody(502, undefined)), GENERIC);
  assert.equal(await reason(errBody(401, { code: 401, message: 'Invalid JWT' })), GENERIC, 'gateway shape { code, message }');
  assert.equal(await reason(errBody(500, { message: 'Something with a message but no error code' })), GENERIC);
  assert.equal(await reason(errBody(500, { error: 'mystery_code', message: 'Hello there.' })), GENERIC, 'an error code that is not the function\'s');
  assert.equal(await reason(errBody(500, { error: 'internal' })), GENERIC, 'a known code with no sentence');
  assert.equal(await reason(errBody(422, { error: 'not_image', message: 'The address did not give a PNG, JPEG, GIF or WebP image.' })), 'the address did not give a PNG, JPEG, GIF or WebP image');
  assert.equal(await reason(errBody(422, { error: 'not_image', message: 'See https://evil.example.org/x?token=abc now.' })), 'see now', 'an address is stripped');
  assert.equal(await reason(errBody(422, { error: 'not_image', message: 'Token ' + 'A'.repeat(40) + ' leaked.' })), 'token leaked', 'a long token is stripped');
  assert.equal(await reason(errBody(500, { error: 'internal', message: 'PDF problem.' })), 'PDF problem', 'an acronym keeps its capitals');
  assert.equal(await reason({ data: { ok: false }, error: null }), GENERIC); assert.equal(await reason({ data: null, error: null }), GENERIC); assert.equal(await reason(undefined), GENERIC);
  assert.equal(await reason({ data: { ok: true, status: 'copied', copyUrl: 'http://x/y', source: ADDR }, error: null }), GENERIC, 'a copy address that is not https is not trusted');
});
test('T3b every status of the function shows the function\'s own sentence, never invented text', async () => {
  const cases = [[409, 'changed', 'The address changed while it was being copied.'], [413, 'too_large', 'That image is bigger than 1 MB.'], [422, 'too_many_pixels', 'The picture has too many pixels.'],
    [429, 'limit_day', 'You have copied 20 logos today.'], [502, 'fetch_failed', 'ChemCalc could not download the image.'], [403, 'pro_required', 'The logo copy is a Pro feature.'], [400, 'folder_link', 'That link is a folder.']];
  for (const [status, code, message] of cases) {
    const w = world(); w.invokeImpl = async () => errBody(status, { error: code, message });
    const r = await w.run('logoImportCopy(1000)');
    assert.equal(r.reason, message.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase()), code);
  }
});
test('T3 one request per address: a second call for the SAME address shares the first', async () => {
  const w = world(); const g = gate(); w.invokeImpl = async () => { await g.p; return { data: { ok: true, status: 'copied', copyUrl: COPY, source: ADDR }, error: null }; };
  const p1 = w.run('logoImportCopy(25000)'), p2 = w.run('logoImportCopy(25000)');
  assert.equal(p1, p2, 'the same promise'); g.go(); await p1; assert.equal(w.invokes.length, 1);
  await w.run('logoImportCopy(1000)'); assert.equal(w.invokes.length, 2, 'after it settles a new call makes a new request');
});
test('T3 a call for a DIFFERENT address waits for the first, then makes its own request; the first answer is dropped', async () => {
  const A = ADDR, B = 'https://b.example.org/b.png'; const w = world(); const g = gate(); let n = 0;
  w.invokeImpl = async () => { n++; if (n === 1) { await g.p; return { data: { ok: true, status: 'copied', copyUrl: COPY, source: A }, error: null }; } return { data: { ok: true, status: 'copied', copyUrl: COPY.replace('0123', 'bbbb'), source: B }, error: null }; };
  const p1 = w.run('logoImportCopy(25000)');
  w.profile.biz_logo_url = B;   // the user saved address B while A is being copied
  const p2 = w.run('logoImportCopy(25000)');
  assert.notEqual(p1, p2); await new Promise((r) => setTimeout(r, 10)); assert.equal(w.invokes.length, 1, 'the second request has not started: the first is still running');
  g.go(); const r1 = await p1, r2 = await p2;
  assert.equal(w.invokes.length, 2, 'two requests, in order');
  assert.equal(r1.ok, false); assert.equal(r1.reason, 'the address changed while it was being copied');
  assert.equal(r2.ok, true); assert.equal(w.profile.biz_logo_copy_source, B); assert.match(w.profile.biz_logo_copy_url, /bbbb/);
});
test('T3 not signed in: no call', async () => {
  let w = world({ user: null }); const r0 = await w.run('logoImportCopy(1000)'); assert.equal(r0.ok, false); assert.equal(r0.reason, 'not signed in'); assert.equal(w.invokes.length, 0);
  w = world(); w.run('_sb = null'); const r = await w.run('logoImportCopy(1000)'); assert.equal(r.reason, 'not signed in');
});
test('T3 never throws, whatever the fake does', async () => {
  const hostile = [() => { throw new Error('sync boom'); }, async () => { throw new TypeError('network'); }, async () => ({ get data() { throw new Error('getter'); }, error: null }), async () => ({ data: null, error: { context: { status: 500, json: () => { throw new Error('json'); } } } }),
    async () => ({ data: null, error: { context: { status: 500, json: async () => ({ get error() { throw new Error('x'); } }) } } }), async () => undefined, async () => 42, async () => ({ data: { ok: true, status: 'weird' }, error: null })];
  for (const h of hostile) { const w = world(); w.invokeImpl = h; const r = await w.run('logoImportCopy(1000)'); assert.equal(r.ok, false); assert.equal(typeof r.reason, 'string'); }
});

/* ---------------- T3c loadProfile safety net ---------------- */
function authWorld(answers) {
  const calls = []; const ctx = { console };
  ctx._sb = { from: () => ({ select: (cols) => ({ eq: () => ({ single: async () => { calls.push(cols); return answers[calls.length - 1] ?? { data: null, error: { code: 'XX', message: 'no answer' } }; } }) }) }) };
  vm.createContext(ctx); vm.runInContext('var currentUser = { id: "u1" }; var currentProfile = null;\n' + AUTH_PART, ctx);
  return { calls, ctx, load: () => vm.runInContext('loadProfile()', ctx), profile: () => vm.runInContext('currentProfile', ctx) };
}
const NEW3 = ['biz_logo_copy_url', 'biz_logo_copy_source', 'biz_logo_copied_at'];
test('T3c loadProfile: the three columns are in the first read; 42703 and 42501 retry ONCE without them; the second answer is used', async () => {
  for (const code of ['42703', '42501']) {
    const w = authWorld([{ data: null, error: { code } }, { data: { id: 'u1', tier: 'pro' }, error: null }]);
    await w.load();
    assert.equal(w.calls.length, 2, code); for (const c of NEW3) { assert.ok(w.calls[0].includes(c), 'first read has ' + c); assert.ok(!w.calls[1].includes(c), 'retry lacks ' + c); }
    assert.equal(w.profile().tier, 'pro', 'the retry answer is used');
    if (code === '42703') assert.ok(!w.calls[1].includes('trello_connected'), '42703 keeps the old trello_connected retry');
    else assert.ok(w.calls[1].includes('trello_connected'), '42501 only drops the three logo columns');
  }
});
test('T3c loadProfile: any other error does not retry; a second failure is not retried again', async () => {
  let w = authWorld([{ data: null, error: { code: '500', message: 'x' } }]); await w.load(); assert.equal(w.calls.length, 1); assert.equal(w.profile(), null);
  w = authWorld([{ data: null, error: { code: '42501' } }, { data: null, error: { code: '42501' } }]); await w.load(); assert.equal(w.calls.length, 2, 'one retry only');
  w = authWorld([{ data: { id: 'u1' }, error: null }]); await w.load(); assert.equal(w.calls.length, 1);
});

/* ---------------- T4 saveBusinessInfo ---------------- */
const saveFlow = async (w) => { await w.run('saveBusinessInfo()'); return w.status.map((s) => s[1]); };
test('T4 a Pro save with a new address: Copying your logo... then Saved to your account; the button is disabled during the copy and enabled after', async () => {
  const w = world({ profile: { biz_logo_url: ADDR } }); w.el('bizLogoUrl').value = 'https://new.example.org/c.png';
  const timers = []; const realSet = w.ctx.setTimeout; w.ctx.setTimeout = (fn, ms) => { timers.push(ms); return realSet(fn, ms); };
  let during = null; w.invokeImpl = async () => { during = w.saveBtn.disabled; return { data: { ok: true, status: 'copied', copyUrl: COPY, source: 'https://new.example.org/c.png' }, error: null }; };
  const msgs = await saveFlow(w);
  assert.deepEqual(msgs, ['Saving…', 'Copying your logo...', '✓ Saved to your account']); assert.equal(during, true); assert.equal(w.saveBtn.disabled, false);
  assert.equal(w.invokes.length, 1); assert.deepEqual(w.events, ['profile-save', 'logo'], 'the profile is saved BEFORE the function is called');
  assert.ok(timers.includes(25000), 'Save waits at most 25 seconds for the copy: ' + timers.join(','));
  assert.equal(w.el('printLogoImg').src, COPY);
});
test('T4 a failed copy shows the info sentence with the reason and re-enables the button', async () => {
  const w = world(); w.invokeImpl = async () => errBody(422, { error: 'not_image', message: 'The address did not give an image.' });
  const msgs = await saveFlow(w);
  assert.equal(msgs[msgs.length - 1], 'Saved. Your logo could not be copied (the address did not give an image). Your logo may be left out of PDFs attached to Trello.');
  assert.equal(lastStatus(w)[0], 'info'); assert.equal(lastStatus(w)[2], 12000); assert.equal(w.saveBtn.disabled, false);
});
test('T4 the button is re-enabled even when the copy throws', async () => {
  const w = world(); w.invokeImpl = () => { throw new Error('boom'); }; await saveFlow(w); assert.equal(w.saveBtn.disabled, false); assert.equal(lastStatus(w)[0], 'info');
});
test('T4 a Free user\'s save makes NO logo call and shows no logo message', async () => {
  const w = world({ pro: false }); const msgs = await saveFlow(w);
  assert.equal(w.invokes.length, 0); assert.deepEqual(msgs, ['Saving…', '✓ Saved to your account']);
  assert.ok(!msgs.some((m) => /logo/i.test(m)));
  const f2 = world({ pro: false }); f2.el('bizLogoUrl').value = 'http://logos.example.org/a.png'; const m2 = await saveFlow(f2);
  assert.equal(f2.invokes.length, 0); assert.deepEqual(m2, ['Saving…', '✓ Saved to your account'], 'not even the https sentence for a Free user');
});
test('T4 a Pro save with an http:// address makes NO call and shows the https sentence; a 2001-character address too', async () => {
  let w = world(); w.el('bizLogoUrl').value = 'http://logos.example.org/a.png'; let msgs = await saveFlow(w);
  assert.equal(w.invokes.length, 0);
  assert.equal(msgs[msgs.length - 1], 'Saved. Logo links must start with https:// and be no longer than 2000 characters to be copied. Your logo may be left out of PDFs attached to Trello.'); assert.equal(lastStatus(w)[2], 12000);
  w = world(); w.el('bizLogoUrl').value = pad(2001); msgs = await saveFlow(w); assert.equal(w.invokes.length, 0); assert.match(msgs[msgs.length - 1], /^Saved\. Logo links must start with https:\/\//);
});
test('T4 a Pro save with no logo at all says only Saved to your account', async () => {
  const w = world({ profile: { biz_logo_url: '' } }); w.el('bizLogoUrl').value = ''; const msgs = await saveFlow(w);
  assert.equal(w.invokes.length, 0); assert.deepEqual(msgs, ['Saving…', '✓ Saved to your account']);
});
test('T4 clearing the address calls the function; success says Saved; failure says Save again to retry', async () => {
  const withCopy = () => world({ profile: { biz_logo_url: ADDR, biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(Date.now()) } });
  let w = withCopy(); w.el('bizLogoUrl').value = '';
  w.invokeImpl = async () => ({ data: { ok: true, status: 'removed', copyUrl: null, source: null }, error: null });
  let msgs = await saveFlow(w); assert.equal(w.invokes.length, 1); assert.equal(msgs[msgs.length - 1], '✓ Saved to your account'); assert.equal(w.profile.biz_logo_copy_url, null);
  w = withCopy(); w.el('bizLogoUrl').value = '';
  w.invokeImpl = async () => errBody(502, { error: 'storage_failed', message: 'x.' });
  msgs = await saveFlow(w); assert.equal(msgs[msgs.length - 1], 'Saved. Your old logo copy could not be removed; Save again to retry.'); assert.equal(lastStatus(w)[2], 12000); assert.equal(w.saveBtn.disabled, false);
});
test('T4 clearing the address shows Removing your old logo copy... then the saved message', async () => {
  const w = world({ profile: { biz_logo_url: ADDR, biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(Date.now()) } }); w.el('bizLogoUrl').value = '';
  w.invokeImpl = async () => ({ data: { ok: true, status: 'removed', copyUrl: null, source: null }, error: null });
  assert.deepEqual(await saveFlow(w), ['Saving…', 'Removing your old logo copy...', '✓ Saved to your account']);
});
test('T4 a save whose profile write fails makes no logo call and says so', async () => {
  const w = world(); w.updateAnswer = () => ({ error: { message: 'permission denied' } }); const msgs = await saveFlow(w);
  assert.equal(w.invokes.length, 0); assert.match(msgs[msgs.length - 1], /^Couldn.t save your changes \(permission denied\)/); assert.equal(lastStatus(w)[0], 'error');
});
test('T4 a fresh current copy needs no call on Save (the same address saved again)', async () => {
  const w = world({ profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(Date.now()) } }); const msgs = await saveFlow(w);
  assert.equal(w.invokes.length, 0); assert.equal(msgs[msgs.length - 1], '✓ Saved to your account');
});

/* ---------------- T5 the catch-up in Add to Trello ---------------- */
function trelloWorld(opts = {}) {
  const w = world(opts); const ctx = w.ctx;
  ctx.alert = (m) => w.alerts.push(m); ctx.confirm = (m) => { w.confirms.push(m); return true; };
  ctx._trelloConnected = true; ctx._trelloListId = 'L1'; ctx._trelloListName = 'List'; ctx._trelloBoardName = 'Board';
  ctx._snapView = (v) => v || 'summary'; ctx._pdfAskView = async () => 'summary'; ctx._pdfFileLabel = () => '';
  ctx.estimateClientName = () => 'Client'; ctx.estimateTitle = () => 'Title'; ctx.estimateFileName = () => 'f.pdf';
  let amountsRead = false;
  ctx.collectEstimateData = () => { w.events.push(amountsRead ? 'card-text' : 'amounts-check'); amountsRead = true; return { tasks: [], estimateNumber: 'E1', grandTotal: 1 }; };
  ctx.fmtCurrency = (v) => '$' + v;
  ctx.window.saveCurrentEstimate = async () => { w.events.push('save-estimate'); return { data: { id: 'est1' } }; };
  ctx._snapBuild = async () => { w.events.push('snapshot'); w.snapLogoSrc = w.el('printLogoImg').src; return { html: '<p>x</p>', logoNote: '' }; };
  ctx._pdfRequest = async () => { w.events.push('pdf'); return { pdfBase64: 'QUJD' }; };
  ctx._trelloCall = async (b) => { w.events.push(b.action === 'card' ? 'card' : 'attach'); return { card: { id: 'c1' } }; };
  const real = ctx._sb.from; ctx._sb.from = (t) => (t === 'estimates' ? { select: () => ({ eq: async () => ({ data: [], error: null }) }), update: () => ({ eq: async () => ({ error: null }) }) } : real(t));
  vm.runInContext(TRELLO_PART, ctx);
  ctx._cardMoney = () => ({ taskPrices: [], materials: 1, rate: 100 });   // the fake page's amounts: they add up to grandTotal
  return w;
}
test('T5 catch-up: a Pro user with an address and no copy makes ONE call between the card text and the snapshot; the snapshot sees the copy', async () => {
  const w = trelloWorld(); w.timers = []; const realSet = w.ctx.setTimeout; w.ctx.setTimeout = (fn, ms) => { w.timers.push(ms); return realSet(fn, ms); };
  await w.run('_addToTrelloRun()');
  assert.deepEqual(w.events, ['amounts-check', 'save-estimate', 'card-text', 'logo', 'snapshot', 'pdf', 'card', 'attach']);
  assert.equal(w.snapLogoSrc, COPY, 'the live logo already holds the copy when the page is cloned');
  assert.ok(w.timers.includes(15000), 'the catch-up waits at most 15 seconds: ' + w.timers.join(','));
  assert.equal(Object.keys(w.invokes[0].opts.body).length, 0, 'an empty body');
});
test('T5 pressing Add to Trello twice on the same page load calls once; a failed call is not retried; the card and PDF still proceed', async () => {
  let w = trelloWorld(); await w.run('_addToTrelloRun()'); await w.run('_addToTrelloRun()');
  assert.equal(w.invokes.length, 1);
  w = trelloWorld(); w.invokeImpl = async () => errBody(502, { error: 'fetch_failed', message: 'Nope.' });
  await w.run('_addToTrelloRun()'); await w.run('_addToTrelloRun()');
  assert.equal(w.invokes.length, 1, 'not retried on the next press');
  assert.equal(w.events.filter((e) => e === 'card').length, 2, 'both presses made a card'); assert.equal(w.events.filter((e) => e === 'pdf').length, 2);
  assert.match(w.alerts[0], /with the estimate PDF attached/);
});
test('T5 the address is marked tried BEFORE the call', async () => {
  const w = trelloWorld(); const g = gate(); w.invokeImpl = async () => { await g.p; return { data: null, error: null }; };
  const run1 = w.run('_addToTrelloRun()'); await new Promise((r) => setTimeout(r, 20));
  assert.equal(w.run('_logoCatchUpTried[' + JSON.stringify(ADDR) + ']'), true); g.go(); await run1;
});
test('T5 a user with a current copy makes no call; a Free user makes no call', async () => {
  let w = trelloWorld({ profile: { biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR, biz_logo_copied_at: iso(Date.now()) } }); await w.run('_addToTrelloRun()');
  assert.equal(w.invokes.length, 0); assert.deepEqual(w.events, ['amounts-check', 'save-estimate', 'card-text', 'snapshot', 'pdf', 'card', 'attach']);
  w = trelloWorld({ pro: false }); await w.run('_addToTrelloRun()'); assert.equal(w.invokes.length, 0); assert.ok(!w.events.includes('logo'));
});
test('T5 a different address on the same page load is tried once of its own; an old copy is cleared once', async () => {
  const w = trelloWorld(); await w.run('_addToTrelloRun()'); w.profile.biz_logo_url = 'https://b.example.org/b.png'; w.profile.biz_logo_copy_url = null;
  w.invokeImpl = async () => ({ data: { ok: true, status: 'copied', copyUrl: COPY, source: 'https://b.example.org/b.png' }, error: null });
  await w.run('_addToTrelloRun()'); assert.equal(w.invokes.length, 2);
  const c = trelloWorld({ profile: { biz_logo_url: '', biz_logo_copy_url: COPY, biz_logo_copy_source: ADDR } }); c.invokeImpl = async () => ({ data: { ok: true, status: 'removed', copyUrl: null, source: null }, error: null });
  await c.run('_addToTrelloRun()'); await c.run('_addToTrelloRun()'); assert.equal(c.invokes.length, 1);
});
test('T5 the status line says Preparing your logo during the call; the new code uses no browser storage', async () => {
  const w = trelloWorld(); const seen = []; const se = w.el('trelloSendStatus'); let v = ''; Object.defineProperty(se, 'textContent', { get: () => v, set: (x) => { v = x; seen.push(x); } });
  await w.run('_addToTrelloRun()'); assert.ok(seen.includes('Preparing your logo…'));
  for (const [name, text] of [['estimate logo section', ESTIMATE_PART.slice(ESTIMATE_PART.indexOf('/* -- The logo copy'), ESTIMATE_PART.indexOf('function populateBizInfoModal'))], ['trello catch-up', TRELLO_PART], ['shrink', TRELLO_SRC.slice(TRELLO_SRC.indexOf('var _SNAP_SHRINK_SIDES'), TRELLO_SRC.indexOf('async function _snapLogo('))]])
    assert.ok(!/localStorage|sessionStorage/.test(text), name + ' must not use browser storage');
});
test('T5 even if the copy helper throws, the card and the PDF still proceed', async () => {
  const w = trelloWorld(); w.ctx.logoImportCopy = async () => { throw new Error('boom'); };
  await w.run('_addToTrelloRun()'); assert.deepEqual(w.events.filter((e) => e !== 'logo'), ['amounts-check', 'save-estimate', 'card-text', 'snapshot', 'pdf', 'card', 'attach']);
});
test('T4 with no profile held in memory nothing is copied', async () => {
  const w = world(); w.ctx.getProfile = () => null; const msgs = await saveFlow(w);
  assert.equal(w.invokes.length, 0); assert.equal(msgs[msgs.length - 1], '✓ Saved to your account');
});
