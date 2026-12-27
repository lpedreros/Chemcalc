// Tests of supabase/functions/send-feedback/handler.ts.   node --test tools/verify/send_feedback_handler.test.mjs   (Node 22.18+/24: runs the .ts directly)
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle, ALLOWED_ORIGINS, LIMITS, MAX_BODY_BYTES, MAX_DESCRIPTION } from '../../supabase/functions/send-feedback/handler.ts';
import { createWorld, ENV, NOW, HOUR, RESEND_KEY, SERVICE_KEY, ANON_KEY, sha256Hex, tokenFor, confirmedUser, resendCalls, logWrites } from './send_feedback_fakes.mjs';

const REAL = JSON.parse(readFileSync(new URL('./send_feedback_real_payloads.json', import.meta.url), 'utf8'));
const URL_FN = 'https://proj.supabase.co/functions/v1/send-feedback';
const REPLY = 'Visitor@Example.com';
const SUCCESS = { success: true, message: 'Feedback sent successfully' };

let w; const logs = [];   // every console line of the whole run, checked at the end
const keep = (...a) => logs.push(a.map(String).join(' '));
const real = { error: console.error, warn: console.warn, log: console.log };
beforeEach(() => { w = createWorld(); console.error = keep; console.warn = keep; console.log = keep; });
after(() => Object.assign(console, real));

const good = (over = {}) => ({
  calculatorName: 'MEKP Calculator', feedbackType: 'Bug Report', description: 'The drops look wrong.',
  browserInfo: 'Mozilla/5.0 test', replyEmail: REPLY, sourceUrl: 'https://chemcalc.co/mekpcalc.html', ...over,
});
// Without `as`, the request carries the anon key, as the site sends it for a visitor. `as` is an account id; `token` is sent as it is.
const call = (body, { as, token, origin = 'https://chemcalc.co', method = 'POST', raw, env = ENV } = {}) =>
  handle(new Request(URL_FN, {
    method,
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}), ...(token === null ? {} : { Authorization: 'Bearer ' + (token ?? (as ? tokenFor(as) : ANON_KEY)) }) },
    body: method === 'POST' ? (raw ?? JSON.stringify(body)) : undefined,
  }), { env, fetch: w.fetch, now: () => NOW });
const statuses = async (n, opts) => { const out = []; for (let i = 0; i < n; i++) out.push((await call(good(), opts)).status); return out; };
const email = () => resendCalls(w).at(-1).body;
const refused = async (body, opts) => {
  const r = await call(body, opts);
  assert.equal(r.status, 400, JSON.stringify(body)?.slice(0, 120));
  assert.deepEqual(await r.json(), { error: 'Invalid request' });
  assert.equal(w.calls.length + w.authCalls.length, 0, 'nothing is looked up, written or sent');
};

test('origins: the three ChemCalc origins are echoed, any other is not, and a preflight answers 204', async () => {
  assert.deepEqual(ALLOWED_ORIGINS, ['https://chemcalc.co', 'https://www.chemcalc.co', 'https://testing.chemcalc.co']);
  for (const o of ALLOWED_ORIGINS) {
    const r = await call(undefined, { method: 'OPTIONS', origin: o });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), o);
    for (const h of ['authorization', 'x-client-info', 'apikey', 'content-type']) assert.ok(r.headers.get('access-control-allow-headers').includes(h), h);
  }
  assert.equal((await call(undefined, { method: 'OPTIONS', origin: 'https://example.com' })).headers.get('access-control-allow-origin'), null);
  assert.equal((await call(undefined, { method: 'GET' })).status, 405);
  assert.equal(w.calls.length, 0);
});
test('limit: 5 emails from visitors without an account in 24 hours, all of them together', async () => {
  assert.equal(LIMITS.visitors, 5);
  assert.deepEqual(await statuses(6), [200, 200, 200, 200, 200, 429]);
  assert.equal(resendCalls(w).length, 5);
  assert.equal(w.rows.length, 5, 'the refused request leaves no row');
});
test('limit: 3 emails per signed-in account, whatever the visitors have used', async () => {
  w.seed(null, HOUR, 5);
  assert.deepEqual(await statuses(4, { as: 'u-1' }), [200, 200, 200, 429]);
  assert.equal((await call(good(), { as: 'u-2' })).status, 200);
  assert.equal(resendCalls(w).length, 4);
});
test('limit: 10 emails from all signed-in accounts together, and visitors keep their own 5', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call(good(), { as: 'u-' + i })).status, 200);
  const r = await call(good(), { as: 'u-99' });
  assert.equal(r.status, 429);
  assert.deepEqual(await r.json(), { error: 'Too many requests' });
  assert.equal(resendCalls(w).length, 10);
  assert.equal((await call(good())).status, 200);
});
test('limit: the 24 hours are rolling: a row 25 hours old no longer counts, one 23 hours old does', async () => {
  w.seed(null, 25 * HOUR, 5);
  assert.equal((await call(good())).status, 200);
  w.seed(null, 23 * HOUR, 4);
  assert.equal((await call(good())).status, 429);
});
test('signed in: Auth accepts the token and the address is confirmed; only a hash of the account id is stored', async () => {
  await call(good(), { as: 'u-1' });
  assert.equal(w.rows[0].account_hash, await sha256Hex('u-1'));
  assert.equal(w.authCalls[0].headers.apikey, SERVICE_KEY);
  assert.equal(w.authCalls[0].headers.authorization, 'Bearer ' + tokenFor('u-1'));
});
test('everyone else is a visitor and still sends: no token, the anon key, a bad token, an unconfirmed, anonymous or address-less account', async () => {
  w.tokens['unconfirmed.token.aaaaaaaaaaaaaaaa'] = { user: confirmedUser('u-1', { email_confirmed_at: null }) };
  w.tokens['anonymous.token.aaaaaaaaaaaaaaaaaa'] = { user: confirmedUser('u-2', { is_anonymous: true }) };
  w.tokens['no.address.token.aaaaaaaaaaaaaaaaa'] = { user: confirmedUser('u-3', { email: '' }) };
  const tokens = [null, ANON_KEY, 'expired.token.aaaaaaaaaaaaaaaaaaaa', ...Object.keys(w.tokens)];
  for (const token of tokens.slice(0, 5)) assert.equal((await call(good(), { token })).status, 200, String(token));
  assert.ok(w.rows.length === 5 && w.rows.every((r) => r.account_hash === null));
  assert.equal((await call(good(), { token: tokens[5] })).status, 429, 'all of them share the visitors\' five');
});
test('a sign-in that cannot be checked counts as a visitor: Auth down, slow, erroring, rate-limiting or unreadable', async () => {
  for (const fail of [{ authThrows: true }, { authTimeout: true }, { authStatus: 500 }, { authStatus: 429 }, { authBadJson: true }]) {
    w = createWorld(); w.fail = fail;
    assert.equal((await call(good(), { as: 'u-1' })).status, 200, JSON.stringify(fail));
    assert.equal(w.rows[0].account_hash, null);
  }
});
test('write first, count second: the request\'s own row is written before any count', async () => {
  await call(good(), { as: 'u-1' });
  assert.deepEqual(w.calls.slice(0, 3).map((c) => c.method), ['POST', 'GET', 'GET']);
});
test('20 visitor requests at once give at most 5 emails', async () => {
  w.latency = true;
  const out = await Promise.all(Array.from({ length: 20 }, () => call(good())));
  const sent = out.filter((r) => r.status === 200).length;
  assert.ok(sent <= 5, String(sent));
  assert.equal(resendCalls(w).length, sent);
  assert.equal(w.rows.length, sent, 'only the sent requests keep a row');
});
test('20 requests at once from one account give at most 3 emails, and 20 accounts at once at most 10', async () => {
  w.latency = true;
  await Promise.all(Array.from({ length: 20 }, () => call(good(), { as: 'u-1' })));
  assert.ok(resendCalls(w).length <= 3, String(resendCalls(w).length));
  w = createWorld(); w.latency = true;
  await Promise.all(Array.from({ length: 20 }, (_, i) => call(good(), { as: 'u-' + i })));
  assert.ok(resendCalls(w).length <= 10, String(resendCalls(w).length));
});
test('its own table: every database request is for feedback_send_log, none for email_send_log', async () => {
  await statuses(6);
  await call(good(), { as: 'u-1' });
  const db = w.calls.filter((c) => c.url.includes('/rest/v1/'));
  assert.ok(db.length > 0 && db.every((c) => new URL(c.url).pathname === '/rest/v1/feedback_send_log'));
  assert.ok(!readFileSync(new URL('../../supabase/functions/send-feedback/handler.ts', import.meta.url), 'utf8').includes('email_send_log'));
});
test('a row holds an id and an account hash only: no address, no IP, no message text', async () => {
  await call(good());
  await call(good(), { as: 'u-1' });
  for (const c of logWrites(w).filter((c) => c.url.includes('/rest/'))) assert.deepEqual(Object.keys(c.body).sort(), ['account_hash', 'id']);
  const database = JSON.stringify(w.calls.filter((c) => c.url.includes('/rest/')).map((c) => [c.url, c.body]));
  for (const secret of [REPLY, REPLY.toLowerCase(), 'The drops look wrong', 'u-1@example.com', 'Mozilla', 'mekpcalc']) assert.ok(!database.includes(secret), secret);
});
test('rows older than 30 days are deleted, and a failed clean-up changes nothing', async () => {
  w.seed(null, 31 * 24 * HOUR, 2); w.seed(null, 29 * 24 * HOUR, 1);
  assert.equal((await call(good())).status, 200);
  assert.equal(w.rows.length, 2);
  w.fail.pruneThrows = true;
  assert.equal((await call(good())).status, 200);
});
test('the table cannot be written or read: 503 and no email', async () => {
  for (const fail of [{ insertThrows: true }, { insertStatus: 404 }, { countThrows: true }, { countStatus: 500 }, { noContentRange: true }]) {
    w = createWorld(); w.fail = fail;
    const r = await call(good());
    assert.equal(r.status, 503, JSON.stringify(fail));
    assert.deepEqual(await r.json(), { error: 'Service unavailable' });
    assert.equal(resendCalls(w).length, 0, JSON.stringify(fail));
    assert.equal(w.rows.length, 0, JSON.stringify(fail));
  }
});
test('a missing setting: 503 and nothing is done', async () => {
  for (const name of Object.keys(ENV)) assert.equal((await call(good(), { env: { ...ENV, [name]: '' } })).status, 503, name);
  assert.equal(w.calls.length, 0);
});
test('Resend refuses the email: 502 and the slot is given back', async () => {
  for (const status of [400, 422, 429, 500]) {
    w = createWorld(); w.fail.resendStatus = status;
    const r = await call(good());
    assert.equal(r.status, 502, String(status));
    assert.deepEqual(await r.json(), { error: 'Email service unavailable' });
    assert.equal(w.rows.length, 0);
  }
});
test('Resend does not answer in time: 502 and the slot is kept', async () => {
  for (const fail of [{ resendTimeout: true }, { resendThrows: true }]) {
    w = createWorld(); w.fail = fail;
    assert.equal((await call(good())).status, 502);
    assert.equal(w.rows.length, 1, JSON.stringify(fail));
  }
});
test('input: a JSON object of at most 12 KB; 3,000 characters of three bytes each fit', async () => {
  assert.equal(MAX_BODY_BYTES, 12 * 1024);
  assert.equal((await call(good({ description: '漢'.repeat(3000) }))).status, 200);
  w = createWorld();
  const sized = (bytes) => { const base = JSON.stringify(good({ pad: '' })); return base.replace('"pad":""', '"pad":"' + 'p'.repeat(bytes - Buffer.byteLength(base)) + '"'); };
  assert.equal((await call(undefined, { raw: sized(MAX_BODY_BYTES) })).status, 200);
  w = createWorld();
  await refused(undefined, { raw: sized(MAX_BODY_BYTES + 1) });
  for (const raw of ['', 'not json', '[1]', '"text"', 'null', '7']) await refused(undefined, { raw });
});
test('input: calculatorName is 1 to 100 characters', async () => {
  assert.equal((await call(good({ calculatorName: 'n'.repeat(100) }))).status, 200);
  w = createWorld();
  for (const v of ['', '   ', 'n'.repeat(101), 7, null, undefined, ['x']]) await refused(good({ calculatorName: v }));
});
test('input: feedbackType is Bug Report, Feature Request, Other or empty', async () => {
  for (const v of ['Bug Report', 'Feature Request', 'Other', '', undefined]) assert.equal((await call(good({ feedbackType: v }))).status, 200, String(v));
  assert.ok(email().html.includes('>Not specified<'));
  w = createWorld();
  for (const v of ['bug report', 'Praise', 1, {}]) await refused(good({ feedbackType: v }));
});
test('input: description is 1 to 3,000 characters', async () => {
  assert.equal(MAX_DESCRIPTION, 3000);
  for (const v of ['a', 'a'.repeat(3000)]) assert.equal((await call(good({ description: v }))).status, 200);
  w = createWorld();
  for (const v of ['', ' \n ', 'a'.repeat(3001), undefined, 5]) await refused(good({ description: v }));
});
test('input: browserInfo is cut at 300', async () => {
  await call(good({ browserInfo: 'b'.repeat(299) + 'CD' }));
  assert.ok(email().html.includes('>' + 'b'.repeat(299) + 'C<'));
  await call(good({ browserInfo: undefined }));
  assert.ok(email().html.includes('Browser/OS</td><td style="padding:6px 0;">Not provided<'));
});
test('input: sourceUrl is used only for an https address of the site, and is left out otherwise', async () => {
  const page = async (sourceUrl) => { w = createWorld(); assert.equal((await call(good({ sourceUrl }))).status, 200, String(sourceUrl)); return /Page<\/td><td style="padding:6px 0;">(.*?)<\/td>/.exec(email().html)[1]; };
  for (const ok of ['https://chemcalc.co/mekpcalc.html', 'https://www.chemcalc.co/awlgrip.html', 'https://testing.chemcalc.co/alexseal.html']) assert.equal(await page(ok), ok);
  for (const no of ['http://chemcalc.co/x', 'https://chemcalc.co.example.com/x', 'https://example.com/?https://chemcalc.co/', 'https://user@chemcalc.co/', 'javascript:alert(1)', 'not a url', 'https://chemcalc.co/' + 'a'.repeat(2000), 7, undefined])
    assert.equal(await page(no), 'Not provided', String(no));
});
test('input: replyEmail is empty or one plain address of at most 254 characters', async () => {
  const domain = (n) => 'a'.repeat(63) + '.' + 'b'.repeat(63) + '.' + 'c'.repeat(63) + '.' + 'd'.repeat(n);
  const longest = 'x'.repeat(254 - 1 - domain(1).length) + '@' + domain(1);
  assert.equal(longest.length, 254);
  for (const v of ['', undefined, "o'brien+boat@example.co.uk", 'a_b.c-d@sub.example.org', longest]) assert.equal((await call(good({ replyEmail: v }))).status, 200, String(v));
  w = createWorld();
  for (const v of ['x' + longest, 'a@b', 'a@@b.co', 'a b@c.co', 'a@c.co, d@e.co', 'a@c.co;d@e.co', 'Name <a@c.co>', '"a"@c.co', ' a@c.co', 'not an address', 12]) await refused(good({ replyEmail: v }));
});
test('no line break or control character reaches the subject or an address', async () => {
  for (const c of ['\n', '\r', '\t', '\u0000', '\u007f', '\u0085', '\u2028', '\u2029']) {
    await refused(good({ calculatorName: 'MEKP' + c + 'Calculator' }));
    await refused(good({ replyEmail: 'a@example.com' + c }));
    await refused(good({ replyEmail: 'a' + c + 'b@example.com' }));
  }
});
test('the email: the same sender, recipient, subject and layout, with every field escaped', async () => {
  await call({
    calculatorName: 'Epifanes Polyurethane Paint & Varnish Calculator', feedbackType: 'Bug Report', description: 'Line "one"\n<b>two</b> & three',
    browserInfo: 'UA <x> & "y"', replyEmail: "o'brien@example.co.uk", sourceUrl: 'https://chemcalc.co/epifanespoly.html?a=1&b=2',
  });
  const e = email();
  assert.equal(resendCalls(w)[0].headers.authorization, `Bearer ${RESEND_KEY}`);
  assert.equal(e.from, 'ChemCalc Feedback <chemcalc-results@thinkandengage.com>');
  assert.deepEqual(e.to, ['info@thinkandengage.com']);
  assert.equal(e.reply_to, "o'brien@example.co.uk");
  assert.equal(e.subject, 'Calculator Feedback: Epifanes Polyurethane Paint & Varnish Calculator');
  assert.equal(e.html, `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#2c3e50;">
      <h2 style="color:#2c3e50;">Calculator Feedback: Epifanes Polyurethane Paint &amp; Varnish Calculator</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
        <tr><td style="padding:6px 0;font-weight:700;width:140px;">Type</td><td style="padding:6px 0;">Bug Report</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Calculator</td><td style="padding:6px 0;">Epifanes Polyurethane Paint &amp; Varnish Calculator</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Page</td><td style="padding:6px 0;">https://chemcalc.co/epifanespoly.html?a=1&amp;b=2</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Browser/OS</td><td style="padding:6px 0;">UA &lt;x&gt; &amp; &quot;y&quot;</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Reply to</td><td style="padding:6px 0;">o'brien@example.co.uk</td></tr>
      </table>
      <div style="background:#f8f9fa;padding:16px 18px;border-radius:5px;white-space:pre-wrap;">Line &quot;one&quot;
&lt;b&gt;two&lt;/b&gt; &amp; three</div>
      <p style="font-size:12px;color:#7f8c8d;margin-top:30px;">
        Sent from the Epifanes Polyurethane Paint &amp; Varnish Calculator feedback form on chemcalc.co.
      </p>
    </div>
  `);
  await call(good({ replyEmail: '' }));
  assert.ok(!('reply_to' in email()));
});
test('success: 200 with the same body as before', async () => {
  const r = await call(good());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), SUCCESS);
});
test('real bodies: what the form sends from each page that has it is accepted', async () => {
  assert.deepEqual(REAL.map((c) => c.page), ['mekpcalc.html', 'awlgrip.html', 'alexseal.html', 'epifanespoly.html']);
  for (const c of REAL) {
    const r = await call(c.body);
    assert.equal(r.status, 200, c.page);
    assert.equal(email().subject, 'Calculator Feedback: ' + c.body.calculatorName);
    assert.ok(email().html.includes(c.body.sourceUrl), c.page);
  }
});
test('index.ts says that verify_jwt is off, which names it needs and which files deploy together, and reads only those names', () => {
  const src = readFileSync(new URL('../../supabase/functions/send-feedback/index.ts', import.meta.url), 'utf8');
  const top = src.slice(0, src.indexOf('import '));
  for (const s of ['verify_jwt is OFF', 'RESEND_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'index.ts, handler.ts']) assert.ok(top.includes(s), s);
  assert.deepEqual([...src.matchAll(/Deno\.env\.get\('([A-Z_]+)'\)/g)].map((m) => m[1]).sort(), ['RESEND_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL']);
});
test('failures give short general answers, and nothing from Resend, no key, address or text is returned or logged', async () => {
  w.fail.resendStatus = 401;
  const answers = [await (await call(good(), { as: 'u-1' })).text()];
  w.fail = { insertStatus: 500 };
  answers.push(await (await call(good())).text());
  answers.push(await (await call(good({ description: '' }))).text());
  for (const a of answers) assert.ok(a.length < 60 && /^\{"error":"[A-Za-z ]+"\}$/.test(a), a);
  const all = logs.join('\n');
  for (const secret of [RESEND_KEY, SERVICE_KEY, ANON_KEY, tokenFor('u-1'), REPLY, REPLY.toLowerCase(), 'u-1@example.com', 'The drops look wrong', 'resend says']) assert.ok(!all.includes(secret), secret);
});
