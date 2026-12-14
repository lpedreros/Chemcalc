// Unit tests for supabase/functions/trello/handler.ts.   node --test tools/verify/trello_handler.test.mjs   (Node 22.18+/24: runs the .ts directly)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handle, ALLOWED_ORIGINS } from '../../supabase/functions/trello/handler.ts';
import { createWorld, ENV, SECRETS, UID_A, UID_B, KEY_A, TOK_A, KEY_B, TOK_B, ANON_KEY } from './trello_fakes.mjs';

const URL_FN = 'https://proj.supabase.co/functions/v1/trello';
let w; let logged;
beforeEach(() => {
  w = createWorld();
  logged = [];
  console.error = (...a) => logged.push(a.map(String).join(' '));
});

const call = (body, { token = 'tokA', origin = 'https://testing.chemcalc.co', method = 'POST', raw } = {}) =>
  handle(new Request(URL_FN, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}) },
    body: method === 'POST' ? (raw ?? JSON.stringify(body)) : undefined,
  }), { env: ENV, fetch: w.fetch });
const noSecrets = (text, label) => { for (const s of SECRETS) assert.ok(!text.includes(s), `${label} leaked a credential`); };
const upstream = () => w.calls.filter((c) => c.url.includes('api.trello.com'));
const rows = () => w.calls.filter((c) => c.url.includes('/rest/v1/'));
const profileLookups = () => rows().filter((c) => c.method === 'GET' && c.url.includes('/rest/v1/profiles'));   // the Pro-plan check the handler makes first
const rpcCalls = (fn) => rows().filter((c) => c.url.endsWith('/rpc/' + fn));   // the Vault SQL functions the handler calls (credentials never ride a profiles request)

/* ---------- CORS ---------- */
test('CORS: preflight answers both site origins, echoes the origin, and allows the headers supabase-js sends', async () => {
  for (const origin of ALLOWED_ORIGINS) {
    const r = await call(null, { method: 'OPTIONS', origin });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), origin);
    assert.equal(r.headers.get('vary'), 'Origin');
    const allowed = r.headers.get('access-control-allow-headers');
    for (const h of ['authorization', 'x-client-info', 'apikey', 'content-type']) assert.ok(allowed.includes(h), h);
  }
  assert.deepEqual(ALLOWED_ORIGINS, ['https://chemcalc.co', 'https://testing.chemcalc.co']);
});
test('CORS: a foreign or missing Origin gets no Allow-Origin header', async () => {
  for (const origin of ['https://evil.example', 'http://testing.chemcalc.co', 'https://chemcalc.co.evil.example', null]) {
    const r = await call(null, { method: 'OPTIONS', origin });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), null, String(origin));
  }
});
test('CORS headers also ride on real responses (success and error)', async () => {
  const ok = await call({ action: 'boards' });
  const bad = await call({ action: 'boards' }, { token: null });
  for (const r of [ok, bad]) assert.equal(r.headers.get('access-control-allow-origin'), 'https://testing.chemcalc.co');
});

/* ---------- identity ---------- */
test('no Authorization header -> 401 and no network call at all', async () => {
  const r = await call({ action: 'boards' }, { token: null });
  assert.equal(r.status, 401);
  assert.equal(w.calls.length, 0);
});
test('the public ANON key as Bearer (what passes verify_jwt:true) is rejected: 401, no profile read, no Trello call', async () => {
  const r = await call({ action: 'boards' }, { token: ANON_KEY });
  assert.equal(r.status, 401);
  assert.equal(rows().length, 0);
  assert.equal(upstream().length, 0);
});
test('a garbage token -> 401', async () => {
  assert.equal((await call({ action: 'boards' }, { token: 'not-a-session' })).status, 401);
  assert.equal(rows().length + upstream().length, 0);
});
test('Auth unreachable -> 503, not a crash and not a pass', async () => {
  w.fail.authThrow = true;
  const r = await call({ action: 'boards' });
  assert.equal(r.status, 503);
  assert.equal(upstream().length, 0);
});
test('a user id sent in the body is ignored: the verified session decides whose credentials are used', async () => {
  const r = await call({ action: 'boards', userId: UID_B, id: UID_B, user_id: UID_B });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(rpcCalls('trello_read_credentials')[0].body).p_user_id, UID_A);   // the verified session's id went to the database, not the body's
  assert.ok(profileLookups()[0].url.includes('id=eq.' + UID_A) && !profileLookups()[0].url.includes(UID_B));   // ...and so did the plan check
  assert.ok(upstream()[0].url.includes(KEY_A) && !upstream()[0].url.includes(KEY_B));
  assert.deepEqual((await r.json()).boards.map((b) => b.id), ['boardA001', 'boardA002']);
});
test('two users get their own data; neither sees the other', async () => {
  const a = await (await call({ action: 'boards' }, { token: 'tokA' })).json();
  const b = await (await call({ action: 'boards' }, { token: 'tokB' })).json();
  assert.deepEqual(a.boards.map((x) => x.name), ['Jobs A', 'Other A']);
  assert.deepEqual(b.boards.map((x) => x.name), ['Jobs B']);
});

/* ---------- boards / lists / card ---------- */
test('boards: same Trello call as before (open boards of the member), returns only id and name, never a credential', async () => {
  const r = await call({ action: 'boards' });
  const text = await r.text();
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(text), { boards: [{ id: 'boardA001', name: 'Jobs A' }, { id: 'boardA002', name: 'Other A' }] });
  noSecrets(text, 'boards response');
  const u = new URL(upstream()[0].url);
  assert.equal(u.pathname, '/1/members/me/boards');
  assert.equal(u.searchParams.get('fields'), 'id,name,closed');
  assert.equal(u.searchParams.get('filter'), 'open');
  assert.equal(u.searchParams.get('key'), KEY_A);
  assert.equal(u.searchParams.get('token'), TOK_A);
});
test('boards: not connected -> 409 not_connected and Trello is never called', async () => {
  w.profiles.get(UID_A).trello_api_key = null;
  const r = await call({ action: 'boards' });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'not_connected');
  assert.equal(upstream().length, 0);
});
test('boards: profile row missing -> 403 pro_check_failed (the plan check fails closed), not a crash', async () => {
  w.profiles.delete(UID_A);
  const r = await call({ action: 'boards' });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, 'pro_check_failed');
});
test('lists: same Trello call, id+name only', async () => {
  const r = await call({ action: 'lists', boardId: 'boardA001' });
  const text = await r.text();
  assert.deepEqual(JSON.parse(text), { lists: [{ id: 'listA001', name: 'Sent A' }, { id: 'listA002', name: 'Done A' }] });
  noSecrets(text, 'lists response');
  const u = new URL(upstream()[0].url);
  assert.equal(u.pathname, '/1/boards/boardA001/lists');
  assert.equal(u.searchParams.get('filter'), 'open');
  assert.equal(u.searchParams.get('fields'), 'id,name');
});
test('lists: a board id that is not a plain id (path tricks, empty, long) -> 400 and nothing is sent anywhere', async () => {
  for (const boardId of ['../members/me/tokens', 'a/b', '', 'x', 'a'.repeat(40), 'board 1', '%2e%2e%2fx', null, 42]) {
    const r = await call({ action: 'lists', boardId });
    assert.equal(r.status, 400, String(boardId));
  }
  assert.equal(w.calls.filter((c) => !c.url.includes('/auth/v1/user') && !profileLookups().includes(c)).length, 0);   // only Auth and the plan lookup
});
test('card: same POST /1/cards form body; the response is just { card: { id } }', async () => {
  const r = await call({ action: 'card', idList: 'listA001', name: 'EST-1 — Ada | Robalo', desc: '**Total:** $5\n- task (1.0 hrs)' });
  const text = await r.text();
  assert.deepEqual(JSON.parse(text), { card: { id: 'card1' } });
  noSecrets(text, 'card response');
  const c = upstream()[0];
  assert.equal(c.method, 'POST');
  assert.equal(new URL(c.url).pathname, '/1/cards');
  assert.equal(c.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(w.cards[0], { idList: 'listA001', name: 'EST-1 — Ada | Robalo', desc: '**Total:** $5\n- task (1.0 hrs)' });
});
test('card: validation (bad list id, empty name, oversize) -> 400 with no Trello call', async () => {
  for (const b of [{ idList: '../x', name: 'n' }, { idList: 'listA001', name: '   ' }, { idList: 'listA001' }, { idList: 'listA001', name: 'n', desc: 'x'.repeat(16385) }, { idList: 'listA001', name: 'n', desc: 5 }]) {
    assert.equal((await call({ action: 'card', ...b })).status, 400, JSON.stringify(b).slice(0, 60));
  }
  assert.equal(upstream().length, 0);
});

/* ---------- Trello failures ---------- */
test('Trello 401 -> 502 trello_unauthorized with a reconnect message; no credential in the answer', async () => {
  w.profiles.get(UID_A).trello_token = 'revokedrevokedrevoked';
  const r = await call({ action: 'boards' });
  const text = await r.text();
  assert.equal(r.status, 502);
  assert.equal(JSON.parse(text).code, 'trello_unauthorized');
  noSecrets(text, 'error response');
});
test('Trello other errors: status passed through as data, 404 and 429 get their own codes', async () => {
  for (const [status, code] of [[404, 'trello_not_found'], [429, 'trello_rate_limited'], [500, 'trello_error']]) {
    w.fail.trelloStatus = status;
    const r = await call({ action: 'boards' });
    assert.equal(r.status, 502);
    assert.equal((await r.json()).code, code);
  }
});
test('a thrown fetch error that names the Trello URL (key and token inside) never reaches the response or the logs', async () => {
  w.fail.trelloThrow = true;
  const r = await call({ action: 'boards' });
  const text = await r.text();
  assert.equal(r.status, 502);
  assert.equal(JSON.parse(text).code, 'trello_unreachable');
  noSecrets(text, 'error response');
  noSecrets(logged.join('\n'), 'server log');
  assert.ok(logged.length > 0, 'the failure was logged (without secrets)');
});
test('database error -> the plan check fails closed (403 pro_check_failed), no secrets in log or response', async () => {
  w.fail.restStatus = 500;
  const r = await call({ action: 'boards' });
  assert.equal(r.status, 403);
  noSecrets(await r.text() + logged.join('\n'), 'db failure');
});

/* ---------- connect ---------- */
test('connect: verifies the pair at Trello first, then stores the pair through the Vault function for the CALLER', async () => {
  const newKey = 'NEWKEYNEWKEY1111222233334444'; const newTok = 'NEWTOKENNEWTOKEN11112222333344445555';
  w.accounts.set(`${newKey}|${newTok}`, { boards: [], lists: {} });
  const r = await call({ action: 'connect', apiKey: newKey, token: newTok, userId: UID_B });
  const text = await r.text();
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(text), { ok: true });
  assert.ok(!text.includes(newKey) && !text.includes(newTok));
  assert.equal(w.calls.filter((c) => c.url.includes('api.trello.com')).length, 1);          // the verification call
  assert.equal(new URL(upstream()[0].url).pathname, '/1/members/me');
  assert.equal(rows().filter((c) => c.method === 'PATCH').length, 0);                       // the credential never rides a profiles PATCH
  assert.equal(rpcCalls('trello_store_credentials').length, 1);
  assert.deepEqual(JSON.parse(rpcCalls('trello_store_credentials')[0].body), { p_user_id: UID_A, p_api_key: newKey, p_token: newTok });
  assert.equal(w.profiles.get(UID_A).trello_token, newTok);
  assert.equal(w.profiles.get(UID_B).trello_token, TOK_B);                                  // the other user is untouched
  assert.equal(w.profiles.get(UID_A).trello_board_id, 'boardA001');                         // board/list choices are not touched
});
test('connect: Trello rejects the pair -> 400 invalid_credentials and NOTHING is written', async () => {
  const r = await call({ action: 'connect', apiKey: 'WRONGKEYWRONGKEY12', token: 'WRONGTOKENWRONGTOKEN12' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).code, 'invalid_credentials');
  assert.equal(rpcCalls('trello_store_credentials').length, 0);
  assert.equal(w.profiles.get(UID_A).trello_token, TOK_A);
});
test('connect: malformed key/token -> 400 before any network call (beyond Auth and the plan lookup)', async () => {
  for (const b of [{ apiKey: '', token: 'x'.repeat(20) }, { apiKey: 'short', token: 'x'.repeat(20) }, { apiKey: 'k'.repeat(20), token: 'bad token with spaces!' }, { apiKey: 'k'.repeat(300), token: 't'.repeat(20) }, {}, { apiKey: 5, token: 6 }]) {
    assert.equal((await call({ action: 'connect', ...b })).status, 400);
  }
  assert.equal(w.calls.filter((c) => !c.url.includes('/auth/v1/user') && !profileLookups().includes(c)).length, 0);
});
test('connect: no profile row for the caller -> 403 pro_check_failed, nothing stored', async () => {
  w.profiles.delete(UID_A);
  const k = 'NEWKEYNEWKEY1111222233334444'; const t = 'NEWTOKENNEWTOKEN11112222333344445555';
  w.accounts.set(`${k}|${t}`, { boards: [], lists: {} });
  assert.equal((await call({ action: 'connect', apiKey: k, token: t })).status, 403);
  assert.equal(rpcCalls('trello_store_credentials').length, 0);
});

/* ---------- disconnect ---------- */
test('disconnect: clears the credentials (Vault function) and the four board/list columns on the caller row, then revokes the token at Trello', async () => {
  const r = await call({ action: 'disconnect' });
  assert.deepEqual(await r.json(), { ok: true, revoked: true });
  const p = w.profiles.get(UID_A);
  for (const k of ['trello_api_key', 'trello_token', 'trello_board_id', 'trello_board_name', 'trello_list_id', 'trello_list_name']) assert.equal(p[k], null, k);
  assert.deepEqual(w.revoked, [TOK_A]);
  assert.equal(w.profiles.get(UID_B).trello_token, TOK_B);
  // order: the clear is written BEFORE the revoke is attempted
  const order = w.calls.map((c) => (c.url.endsWith('/rpc/trello_clear_credentials') ? 'clear' : c.method === 'PATCH' ? 'board' : c.method === 'DELETE' ? 'revoke' : null)).filter(Boolean);
  assert.deepEqual(order, ['clear', 'board', 'revoke']);
  assert.deepEqual(JSON.parse(rows().find((c) => c.method === 'PATCH').body), { trello_board_id: null, trello_board_name: null, trello_list_id: null, trello_list_name: null });
});
test('disconnect: a failed revoke does not undo the disconnect; it is reported as revoked:false', async () => {
  w.fail.revokeStatus = 500;
  const r = await call({ action: 'disconnect' });
  assert.deepEqual(await r.json(), { ok: true, revoked: false });
  assert.equal(w.profiles.get(UID_A).trello_token, null);
});
test('disconnect: when the clear fails nothing is revoked and the error is reported', async () => {
  let n = 0; const real = w.fetch;
  w.fetch = (url, init) => (String(url).includes('/rpc/trello_clear_credentials') ? Promise.resolve(new Response('{}', { status: 500 })) : real(url, init));
  const r = await call({ action: 'disconnect' });
  assert.equal(r.status, 500);
  assert.deepEqual(w.revoked, []);
  assert.equal(w.profiles.get(UID_A).trello_token, TOK_A);
});
test('disconnect when nothing is connected is idempotent: ok, revoked:null, no Trello call', async () => {
  const p = w.profiles.get(UID_A); p.trello_api_key = null; p.trello_token = null;
  const r = await call({ action: 'disconnect' });
  assert.deepEqual(await r.json(), { ok: true, revoked: null });
  assert.equal(upstream().length, 0);
});

/* ---------- request shape ---------- */
test('wrong method, unknown action, bad JSON, non-object body, oversize body', async () => {
  assert.equal((await call(null, { method: 'GET' })).status, 405);
  assert.equal((await call({ action: 'nope' })).status, 400);
  assert.equal((await call(null, { raw: '{not json' })).status, 400);
  assert.equal((await call(null, { raw: '[1,2]' })).status, 400);
  assert.equal((await call(null, { raw: '{"action":"card","desc":"' + 'x'.repeat(70000) + '"}' })).status, 413);
});
test('missing server env -> 500 config, never a pass-through', async () => {
  const r = await handle(new Request(URL_FN, { method: 'POST', headers: { Authorization: 'Bearer tokA' }, body: '{}' }), { env: { ...ENV, SUPABASE_SERVICE_ROLE_KEY: '' }, fetch: w.fetch });
  assert.equal(r.status, 500);
  assert.equal(w.calls.length, 0);
});
test('sb_secret_ style service keys (not JWTs) go in apikey only, never as a Bearer', async () => {
  const env = { ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc' };
  const real = w.fetch;
  w.fetch = (url, init) => real(url, init);
  // the fake PostgREST insists on SERVICE_KEY, so only check what the handler sent
  await handle(new Request(URL_FN, { method: 'POST', headers: { Authorization: 'Bearer tokA' }, body: '{"action":"boards"}' }), { env, fetch: w.fetch });
  const r = rows()[0];
  assert.equal(r.headers.apikey, 'sb_secret_abc');
  assert.equal(r.headers.authorization, undefined);
});

/* ---------- attach ---------- */
const PDF_B64 = Buffer.from('%PDF-1.3\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'latin1').toString('base64');
const ATT = { action: 'attach', idCard: 'card0001', filename: 'Atlantic Marine - Spyder - DMG-1.pdf', pdfBase64: PDF_B64 };
const attachCalls = () => upstream().filter((c) => /\/attachments/.test(c.url));

test('attach: sends one multipart upload with a PDF "file" part, key and token in the URL only; answers exactly { attachment: { id } }', async () => {
  const r = await call(ATT);
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.deepEqual(JSON.parse(text), { attachment: { id: 'att1' } });
  noSecrets(text, 'response');
  assert.ok(!text.includes('secret-trello-extra'), 'Trello raw response must not be passed through');
  assert.equal(w.attachments.length, 1);
  const a = w.attachments[0];
  assert.equal(a.idCard, 'card0001');
  assert.equal(a.isFormData, true);
  assert.equal(a.keyInUrl && a.tokenInUrl, true);
  assert.equal(a.contentTypeHeader, null, 'the handler must not set Content-Type itself');
  const file = a.parts.find((p) => p.name === 'file');
  assert.equal(file.filename, ATT.filename);
  assert.equal(file.type, 'application/pdf');
  assert.equal(file.head, '%PDF-');
  assert.equal(a.parts.find((p) => p.name === 'name').value, ATT.filename);
  assert.equal(a.parts.find((p) => p.name === 'mimeType').value, 'application/pdf');
  assert.deepEqual(a.parts.map((p) => p.name).sort(), ['file', 'mimeType', 'name']);
  const c = attachCalls()[0];
  assert.equal(c.method, 'POST');
  assert.ok(c.url.includes(`key=${KEY_A}`) && c.url.includes(`token=${TOK_A}`));
  assert.ok(!(c.body instanceof FormData && [...c.body.values()].some((v) => typeof v === 'string' && (v.includes(KEY_A) || v.includes(TOK_A)))));
});
test('attach: a non-Pro caller gets the same refusal as the other actions, and nothing reaches Trello', async () => {
  w.profiles.get(UID_A).tier = 'free';
  const r = await call(ATT);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, 'pro_required');
  assert.equal(upstream().length, 0);
});
test('attach: not connected -> 409 not_connected and Trello is never called', async () => {
  const row = w.profiles.get(UID_A); row.trello_api_key = null; row.trello_token = null;
  const r = await call(ATT);
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'not_connected');
  assert.equal(upstream().length, 0);
});
test('attach: bad card id, bad file name, bad base64, not a PDF, oversize -> 4xx and nothing reaches Trello', async () => {
  const bigPdf = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(1500000 - 4, 65)]).toString('base64');   // 1,500,001 bytes
  const cases = {
    'card id with path tricks': { ...ATT, idCard: '../x' },
    'card id too short': { ...ATT, idCard: 'abc' },
    'card id missing': { ...ATT, idCard: undefined },
    'filename with a slash': { ...ATT, filename: 'a/b.pdf' },
    'filename with a backslash': { ...ATT, filename: 'a\\b.pdf' },
    'filename without .pdf': { ...ATT, filename: 'estimate' },
    'filename .exe': { ...ATT, filename: 'estimate.exe' },
    'filename over 120': { ...ATT, filename: 'a'.repeat(121) + '.pdf' },
    'filename empty base': { ...ATT, filename: '.pdf' },
    'not base64': { ...ATT, pdfBase64: 'not base64!!' },
    'empty base64': { ...ATT, pdfBase64: '' },
    'bytes do not start with %PDF-': { ...ATT, pdfBase64: Buffer.from('<html>hello world</html>').toString('base64') },
    'too short to be a PDF': { ...ATT, pdfBase64: Buffer.from('%PDF').toString('base64') },
    'over 1,500,000 decoded bytes': { ...ATT, pdfBase64: bigPdf },
    'base64 field is not a string': { ...ATT, pdfBase64: 12345 },
  };
  for (const [label, body] of Object.entries(cases)) {
    const r = await call(body);
    assert.ok(r.status >= 400 && r.status < 500, `${label}: ${r.status}`);
  }
  assert.equal(attachCalls().length, 0);
  assert.equal(upstream().length, 0);
});
test('attach: the body size limits (65,536 for every other action, 2,100,000 for attach)', async () => {
  const padded = (n) => '{"action":"boards","x":"' + 'x'.repeat(n) + '"}';
  assert.equal((await call(null, { raw: padded(70000) })).status, 413);
  assert.equal((await call(null, { raw: '{"action":"card","desc":"' + 'x'.repeat(70000) + '"}' })).status, 413);
  assert.equal((await call(null, { raw: 'x'.repeat(70000) })).status, 413);
  const bigOk = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(1400000, 66)]).toString('base64');   // ~1.87M base64 chars, 1.4M bytes
  assert.ok(bigOk.length > 65536 && bigOk.length <= 2000000);
  const r = await call({ ...ATT, pdfBase64: bigOk });
  assert.equal(r.status, 200);
  assert.equal(w.attachments[0].parts.find((p) => p.name === 'file').size, 1400005);
  const tooBig = await call(null, { raw: '{"action":"attach","pdfBase64":"' + 'A'.repeat(2100000) + '"}' });
  assert.equal(tooBig.status, 413);
  assert.equal(w.attachments.length, 1);
});
test('attach: Trello 401, 404, 429 and a network failure map to their codes; no credential in the answer or the logs', async () => {
  const expect = { 401: 'trello_unauthorized', 404: 'trello_not_found', 429: 'trello_rate_limited' };
  for (const [status, code] of Object.entries(expect)) {
    w.fail = { trelloStatus: Number(status) };
    const r = await call(ATT);
    const text = await r.text();
    assert.equal(r.status, 502);
    assert.equal(JSON.parse(text).code, code);
    noSecrets(text, status);
  }
  w.fail = { trelloStatus: 500 };
  assert.equal((await (await call(ATT)).json()).code, 'trello_error');
  w.fail = { trelloThrow: true };
  const r = await call(ATT);
  const text = await r.text();
  assert.equal((await JSON.parse(text)).code, 'trello_unreachable');
  noSecrets(text, 'network failure');
  noSecrets(logged.join('\n'), 'logs');
});
test('attach: each caller uploads with only that caller\'s own key and token', async () => {
  const ra = await call(ATT, { token: 'tokA' });
  const rb = await call({ ...ATT, idCard: 'card0002' }, { token: 'tokB' });
  assert.equal(ra.status, 200); assert.equal(rb.status, 200);
  const [ca, cb] = attachCalls();
  assert.ok(ca.url.includes(KEY_A) && ca.url.includes(TOK_A) && !ca.url.includes(KEY_B) && !ca.url.includes(TOK_B));
  assert.ok(cb.url.includes(KEY_B) && cb.url.includes(TOK_B) && !cb.url.includes(KEY_A) && !cb.url.includes(TOK_A));
  w.profiles.get(UID_B).trello_api_key = null; w.profiles.get(UID_B).trello_token = null;
  const rc = await call(ATT, { token: 'tokB' });
  assert.equal(rc.status, 409);
});
test('attach: a credential sent in the body is ignored', async () => {
  const r = await call({ ...ATT, key: KEY_B, token: TOK_B, apiKey: KEY_B });
  assert.equal(r.status, 200);
  const c = attachCalls()[0];
  assert.ok(c.url.includes(KEY_A) && !c.url.includes(KEY_B));
});

/* ---------- updating an existing card: cardState / versionAttachment / updateCard / comment ---------- */
const CARD = 'cardOLD01';
const card = () => w.onCard.get(CARD);
const names = () => card().attachments.map((a) => a.name);
const methods = () => upstream().map((c) => `${c.method} ${new URL(c.url).pathname.replace(/^\/1/, '')}`);
const NEW_ACTIONS = {
  cardState: { idCard: CARD },
  versionAttachment: { idCard: CARD, idAttachment: 'attOLD001', newName: 'Ada - Robalo - EST-1 V1.pdf' },
  updateCard: { idCard: CARD, name: 'New name', desc: 'New desc' },
  comment: { idCard: CARD, text: 'Estimate updated.' },
};
const version = (extra = {}) => call({ action: 'versionAttachment', ...NEW_ACTIONS.versionAttachment, ...extra });

test('new actions: a non-Pro caller is refused and nothing reaches Trello', async () => {
  w.profiles.get(UID_A).tier = 'free';
  for (const [action, body] of Object.entries(NEW_ACTIONS)) {
    const r = await call({ action, ...body });
    assert.equal(r.status, 403, action);
    assert.equal((await r.json()).code, 'pro_required', action);
  }
  assert.equal(upstream().length, 0);
});
test('new actions: not connected -> 409 and Trello is never called; no session -> 401', async () => {
  for (const [action, body] of Object.entries(NEW_ACTIONS)) assert.equal((await call({ action, ...body }, { token: null })).status, 401, action);
  const row = w.profiles.get(UID_A); row.trello_api_key = null; row.trello_token = null;
  for (const [action, body] of Object.entries(NEW_ACTIONS)) {
    const r = await call({ action, ...body });
    assert.equal(r.status, 409, action);
    assert.equal((await r.json()).code, 'not_connected', action);
  }
  assert.equal(upstream().length, 0);
});
test('new actions: ids with path tricks, missing or oversize fields -> 400 and nothing reaches Trello', async () => {
  const bad = [];
  for (const [action, body] of Object.entries(NEW_ACTIONS)) {
    for (const idCard of ['../x', 'card/../me', '', 'abc', 'a'.repeat(40), 'card 0001', null, 7]) bad.push({ action, ...body, idCard });
  }
  const v = { action: 'versionAttachment', ...NEW_ACTIONS.versionAttachment };
  bad.push({ ...v, idAttachment: '../x' }, { ...v, idAttachment: undefined }, { ...v, newName: 'a/b.pdf' }, { ...v, newName: 'name.exe' }, { ...v, newName: 'a'.repeat(260) + '.pdf' }, { ...v, newName: 5 });
  const u = { action: 'updateCard', ...NEW_ACTIONS.updateCard };
  bad.push({ ...u, name: '  ' }, { ...u, name: undefined }, { ...u, desc: undefined }, { ...u, desc: 'x'.repeat(16385) }, { ...u, desc: 5 }, { ...u, name: 'x'.repeat(16385) });
  bad.push({ action: 'comment', idCard: CARD, text: '' }, { action: 'comment', idCard: CARD, text: '   ' }, { action: 'comment', idCard: CARD }, { action: 'comment', idCard: CARD, text: 'x'.repeat(16385) });
  for (const b of bad) assert.equal((await call(b)).status, 400, JSON.stringify(b).slice(0, 80));
  assert.equal(upstream().length, 0);
});
test('cardState: the card and its attachments, only the named fields, no credential', async () => {
  const r = await call({ action: 'cardState', idCard: CARD });
  const text = await r.text();
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(text), {
    found: true,
    card: { id: CARD, closed: false, name: 'Old card', desc: 'old desc', idList: 'listA001' },
    attachments: [
      { id: 'attOLD001', name: 'Ada - Robalo - EST-1.pdf', mimeType: 'application/pdf', date: '2026-12-01T10:00:00.000Z' },
      { id: 'attPHOTO1', name: 'photo EST-1.jpg', mimeType: 'image/jpeg', date: '2026-12-02T10:00:00.000Z' },
    ],
  });
  noSecrets(text, 'cardState');
  assert.deepEqual(methods(), ['GET /cards/cardOLD01', 'GET /cards/cardOLD01/attachments']);
});
test('cardState: an archived card says closed', async () => {
  card().closed = true;
  assert.equal((await (await call({ action: 'cardState', idCard: CARD })).json()).card.closed, true);
});
test('cardState: Trello 404 and 401 are the answer "not found", not an error', async () => {
  const gone = await call({ action: 'cardState', idCard: 'cardGONE1' });
  assert.equal(gone.status, 200);
  assert.deepEqual(await gone.json(), { found: false });
  for (const status of [404, 401]) {
    w.fail = { trelloStatus: status };
    const r = await call({ action: 'cardState', idCard: CARD });
    assert.equal(r.status, 200, String(status));
    assert.deepEqual(await r.json(), { found: false });
  }
});
test('cardState: other Trello failures stay errors (500, 429, unreachable)', async () => {
  for (const [fail, code] of [[{ trelloStatus: 500 }, 'trello_error'], [{ trelloStatus: 429 }, 'trello_rate_limited'], [{ trelloThrow: true }, 'trello_unreachable']]) {
    w.fail = fail;
    const r = await call({ action: 'cardState', idCard: CARD });
    assert.equal(r.status, 502);
    assert.equal((await r.json()).code, code);
  }
});
test('versionAttachment: renames in place when Trello does it, and confirms by reading the card again', async () => {
  const r = await version();
  assert.deepEqual(await r.json(), { path: 'rename', attachment: { id: 'attOLD001', name: 'Ada - Robalo - EST-1 V1.pdf' } });
  assert.deepEqual(names(), ['Ada - Robalo - EST-1 V1.pdf', 'photo EST-1.jpg']);
  assert.deepEqual(methods(), ['GET /cards/cardOLD01/attachments', 'PUT /cards/cardOLD01/attachments/attOLD001', 'GET /cards/cardOLD01/attachments']);
});
test('versionAttachment: falls back to a copy when the rename is ignored or refused; the original goes only after the upload', async () => {
  for (const mode of ['ignored', 'refused']) {
    w = createWorld(); w.renameMode = mode;
    const r = await version();
    const out = await r.json();
    assert.equal(r.status, 200, mode);
    assert.equal(out.path, 'copy', mode);
    assert.equal(out.originalRemoved, true, mode);
    assert.equal(out.attachment.name, 'Ada - Robalo - EST-1 V1.pdf', mode);
    assert.deepEqual(names(), ['photo EST-1.jpg', 'Ada - Robalo - EST-1 V1.pdf'], mode);
    const copy = card().attachments[1];
    assert.equal(Buffer.from(copy.bytes).toString('latin1'), '%PDF-1.3\nold estimate\n%%EOF\n', mode);
    const order = methods().filter((m) => /download|^POST|^DELETE/.test(m));
    assert.equal(order.length, 3, mode);
    assert.ok(/download/.test(order[0]) && /^POST/.test(order[1]) && /^DELETE/.test(order[2]), mode + ' ' + order);
    const dl = upstream().find((c) => c.url.includes('/download/'));
    assert.ok(!dl.url.includes(KEY_A) && !dl.url.includes(TOK_A) && !dl.url.includes('?'), 'no credential in the download URL');
    assert.ok(dl.headers.authorization.includes(KEY_A) && dl.headers.authorization.includes(TOK_A));
    assert.ok(dl.url.startsWith('https://api.trello.com/1/cards/cardOLD01/attachments/attOLD001/download/'));
  }
});
test('versionAttachment fallback: a failed download or upload leaves the original alone', async () => {
  for (const [label, fail] of [['download', { downloadStatus: 401 }], ['upload', { 'POST /attachments': 500 }]]) {
    w = createWorld(); w.renameMode = 'ignored'; w.fail = fail;
    const r = await version();
    assert.equal(r.status, 502, label);
    assert.deepEqual(names(), ['Ada - Robalo - EST-1.pdf', 'photo EST-1.jpg'], label);
    assert.ok(!methods().some((m) => m.startsWith('DELETE')), label);
    noSecrets(await r.text() + logged.join('\n'), label);
  }
});
test('versionAttachment fallback: a failed delete is reported, and both copies stay', async () => {
  w.renameMode = 'ignored'; w.fail = { 'DELETE /attachments/{id}': 500 };
  const out = await (await version()).json();
  assert.deepEqual([out.path, out.originalRemoved], ['copy', false]);
  assert.equal(names().length, 3);
});
test('versionAttachment: an oversize original is not copied', async () => {
  w.renameMode = 'ignored';
  card().attachments[0].bytes = new Uint8Array(10000001);
  const r = await version();
  assert.equal(r.status, 413);
  assert.equal(card().attachments.length, 2);
});
test('versionAttachment ownership: an attachment that is not on that card is refused before anything changes', async () => {
  w.onCard.set('cardOTHER', { id: 'cardOTHER', closed: false, name: 'o', desc: '', idList: 'listA001', attachments: [{ id: 'attOTHER1', name: 'other.pdf', mimeType: 'application/pdf', date: '', bytes: new Uint8Array(5) }] });
  const r = await version({ idAttachment: 'attOTHER1' });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).code, 'attachment_not_found');
  assert.deepEqual(methods(), ['GET /cards/cardOLD01/attachments']);
  assert.equal(w.onCard.get('cardOTHER').attachments[0].name, 'other.pdf');
});
test('versionAttachment: only a PDF can be renamed', async () => {
  const r = await version({ idAttachment: 'attPHOTO1' });
  assert.equal(r.status, 400);
  assert.deepEqual(names(), ['Ada - Robalo - EST-1.pdf', 'photo EST-1.jpg']);
});
test('versionAttachment: a card that is gone -> trello_not_found about the card', async () => {
  const r = await version({ idCard: 'cardGONE1' });
  assert.equal(r.status, 502);
  const out = await r.json();
  assert.deepEqual([out.code, out.error], ['trello_not_found', 'Trello could not find that card.']);
});
test('updateCard: PUT name and description on that card; nothing else changes', async () => {
  const r = await call({ action: 'updateCard', ...NEW_ACTIONS.updateCard });
  assert.deepEqual(await r.json(), { ok: true });
  assert.deepEqual([card().name, card().desc, card().idList, card().closed], ['New name', 'New desc', 'listA001', false]);
  const c = upstream()[0];
  assert.equal(c.method, 'PUT');
  assert.equal(c.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(c.body)), { name: 'New name', desc: 'New desc' });
});
test('updateCard: Trello failure is reported and nothing is claimed', async () => {
  w.fail = { 'PUT /': 500 };
  const r = await call({ action: 'updateCard', ...NEW_ACTIONS.updateCard });
  assert.equal(r.status, 502);
  assert.equal(card().desc, 'old desc');
});
test('comment: POST to the card\'s comments with the text', async () => {
  const text = 'Estimate updated December 13, 2026 (version 2).\n- Total: $1.00 → $2.00';
  const r = await call({ action: 'comment', idCard: CARD, text });
  assert.deepEqual(await r.json(), { ok: true });
  assert.deepEqual(w.comments, [{ idCard: CARD, text }]);
  assert.deepEqual(methods(), ['POST /cards/cardOLD01/actions/comments']);
});
test('comment: 16384 characters pass, Trello failure is reported', async () => {
  assert.equal((await call({ action: 'comment', idCard: CARD, text: 'x'.repeat(16384) })).status, 200);
  w.fail = { 'POST /actions/comments': 500 };
  assert.equal((await call({ action: 'comment', idCard: CARD, text: 'x' })).status, 502);
});
test('new actions: each caller uses only their own key and token; a credential or URL in the body is ignored', async () => {
  for (const [action, body] of Object.entries(NEW_ACTIONS)) await call({ action, ...body, key: KEY_B, token: TOK_B, url: 'https://evil.example/x.pdf' });
  for (const c of upstream()) {
    assert.ok(new URL(c.url).hostname === 'api.trello.com', c.url);
    assert.ok(!c.url.includes(KEY_B) && !c.url.includes(TOK_B));
  }
});
