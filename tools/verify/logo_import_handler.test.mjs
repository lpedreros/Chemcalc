// S1: the logo-import handler, one test per rule, against fakes (Supabase Auth, PostgREST, Storage, the open web, DNS, the clock). No real network.
//   node --test tools/verify/logo_import_handler.test.mjs
// ALL console output of the whole run is captured; the last test proves no address, token, host, user id or object path reached it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, ENV, SUPA, UID_A, UID_B, START, png, gif, jpeg, webpLossy, webpLossless, webpExtended, pad, enc, IMAGES } from './logo_import_fakes.mjs';

const H = await import(process.env.LOGO_IMPORT_HANDLER ? (await import('node:url')).pathToFileURL(process.env.LOGO_IMPORT_HANDLER).href : new URL('../../supabase/functions/logo-import/handler.ts', import.meta.url).href);   // LOGO_IMPORT_HANDLER=<copy of handler.ts>: the mutation script runs the tests against a mutant
const FN = SUPA + '/functions/v1/logo-import';

// ---- capture every console channel for the whole run ----
const captured = [];
for (const ch of ['log', 'info', 'warn', 'error', 'debug']) console[ch] = (...a) => { captured.push(a.map((x) => (typeof x === 'string' ? x : x?.stack || JSON.stringify(x))).join(' ')); };
const worlds = [];

// ---- distinctive strings that must never leave the function through any output ----
const SECRET_HOST = 'secret-logos.example.org';
const RLKEY = 'RLKEYtokenQ7x9ZpL2';
const RESKEY = '0-RESKEYtokenM4n8Vb6';
const DRIVE_ID = 'DRIVEFILEidA1b2C3d4E5f6';
const world = () => { const w = createWorld(); worlds.push(w); return w; };
const call = async (w, { token = 'tokA', method = 'POST', origin = 'https://testing.chemcalc.co', body, headers = {}, deps } = {}) => {
  const h = { Origin: origin, ...headers }; if (token) h.Authorization = 'Bearer ' + token; if (body !== undefined) h['Content-Type'] = 'application/json';
  const req = new Request(FN, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await H.handle(req, deps ?? w.deps());
  res.req = req;
  return res;
};
const body = (r) => r.clone().json();
const ADDR = 'https://logos.example.org/a/logo.png';
const site = (w, href, bytes, extra = {}) => w.site(href, { status: 200, headers: { 'Content-Type': 'text/html' }, body: bytes, ...extra });
const okImport = async (w, address = ADDR, bytes = png()) => { w.setAddress(address); site(w, H.checkAddress(H.directAddress(address.trim())).href, bytes); return call(w); };
const copyPath = (w) => w.profile().biz_logo_copy_url;
const rowsBy = (w, status) => w.log.filter((r) => r.status === status);
const SPELLINGS = ['https://127.0.0.1/a.png', 'https://2130706433/a.png', 'https://0x7f000001/a.png', 'https://0177.0.0.1/a.png', 'https://127.1/a.png', 'https://0/a.png', 'https://[::1]/a.png',
  'https://[::ffff:127.0.0.1]/a.png', 'https://[::127.0.0.1]/a.png', 'https://[64:ff9b::7f00:1]/a.png', 'https://[2002:7f00:1::]/a.png', 'https://LOCALHOST./a.png', 'https://localhost/a.png', 'https://intranet/a.png',
  'https://nas.local/a.png', 'https://db.internal/a.png', 'https://router.lan/a.png', 'https://x.home.arpa/a.png', 'https://8.8.8.8/a.png', 'https://169.254.169.254/latest/meta-data/'];

/* ====================== 1. identity and plan ====================== */
test('no bearer, the anon key, an anonymous user and a bad token are each 401; nothing is fetched, no log row, the profile is not even read', async () => {
  for (const [token, headers] of [[null, {}], [ENV.SUPABASE_ANON_KEY, {}], ['tokAnon', {}], ['nope', {}], [null, { Authorization: 'Basic abc' }]]) {
    const w = world(); w.setAddress(ADDR);
    const r = await call(w, { token, headers });
    assert.equal(r.status, 401, String(token));
    assert.equal((await body(r)).error, 'unauthorized');
    assert.equal(w.webCalls().length + w.dnsCalls().length, 0);
    assert.equal(w.log.length, 0);
    assert.ok(!w.calls.some((c) => c.url?.includes('/rest/v1/profiles')), 'the profile is not read');
  }
});
test('Auth unreachable is 503 auth_unavailable', async () => {
  const w = world(); w.authDown = true; w.setAddress(ADDR);
  const r = await call(w); assert.equal(r.status, 503); assert.equal((await body(r)).error, 'auth_unavailable');
});
test('a user who is not Pro is 403 pro_required; a failed or odd profile lookup is 403 pro_check_failed; nothing fetched, no log row', async () => {
  let w = world(); w.profile().tier = 'free'; w.setAddress(ADDR);
  let r = await call(w); assert.equal(r.status, 403); assert.equal((await body(r)).error, 'pro_required');
  assert.equal(w.webCalls().length + w.dnsCalls().length, 0); assert.equal(w.log.length, 0);
  w = world(); w.failNext.profilesRead = 1; w.setAddress(ADDR);
  r = await call(w); assert.equal(r.status, 403); assert.equal((await body(r)).error, 'pro_check_failed'); assert.equal(w.log.length, 0);
  w = world(); w.profiles.delete(UID_A);
  r = await call(w); assert.equal(r.status, 403); assert.equal((await body(r)).error, 'pro_check_failed', 'no profile row fails closed');
  w = world(); w.profile().tier = 'free'; w.profile().subscription_status = 'active'; await okImport(w);   // an active subscription is Pro
  assert.equal(w.profile().biz_logo_copy_url !== null, true);
  w = world(); w.profile().tier = 'free'; w.profile().subscription_status = 'canceled'; w.setAddress(ADDR);
  r = await call(w); assert.equal((await body(r)).error, 'pro_required');
});
test('the request body is ignored completely: an address and a user id in it change nothing and the body is never read', async () => {
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png()); site(w, 'https://evil.example/x.png', png(), {}); w.host('evil.example', ['93.184.216.35']);
  const r = await call(w, { body: { url: 'https://evil.example/x.png', biz_logo_url: 'https://evil.example/x.png', userId: UID_B, user_id: UID_B, file: '../../x' } });
  assert.equal(r.status, 200);
  assert.equal(r.req.bodyUsed, false, 'the body stream was never consumed');
  assert.deepEqual(w.webCalls().map((c) => c.url), [ADDR]);
  assert.deepEqual(w.objectsOf(UID_B), []);
  assert.equal(w.objectsOf(UID_A).length, 1);
  assert.equal(w.profile(UID_B).biz_logo_copy_url, null);
});

/* ====================== 2. the empty address: remove the copy ====================== */
const seedCopy = (w, { raw = ADDR, ageMs = 86400000, name = 'logo-0123456789abcdef.png', uid = UID_A } = {}) => {
  w.putObject(uid, name);
  Object.assign(w.profile(uid), { biz_logo_url: raw, biz_logo_copy_url: `${SUPA}/storage/v1/object/public/business-logos/${uid}/${name}`, biz_logo_copy_source: raw, biz_logo_copied_at: new Date(w.clockMs - ageMs).toISOString() });
};
test('an empty address deletes every object in the user\'s folder and nulls the three columns; calling again is harmless; no fetch, no DNS, no log row', async () => {
  const w = world(); seedCopy(w); w.putObject(UID_A, 'logo-older.jpg'); w.putObject(UID_B, 'logo-other.png');
  w.setAddress('');
  let r = await call(w); assert.equal(r.status, 200);
  assert.deepEqual(await body(r), { ok: true, status: 'removed', copyUrl: null, source: null });
  assert.deepEqual(w.objectsOf(UID_A), []); assert.deepEqual(w.objectsOf(UID_B), ['logo-other.png'], 'another user\'s folder is untouched');
  assert.deepEqual([w.profile().biz_logo_copy_url, w.profile().biz_logo_copy_source, w.profile().biz_logo_copied_at], [null, null, null]);
  r = await call(w); assert.equal(r.status, 200); assert.deepEqual(await body(r), { ok: true, status: 'none', copyUrl: null, source: null });
  assert.equal(w.webCalls().length + w.dnsCalls().length, 0); assert.equal(w.log.length, 0);
  w.setAddress('   \t '); r = await call(w); assert.equal((await body(r)).status, 'none', 'a blank address is empty too');
});
test('F1: a delete that fails leaves the three columns as they were and answers 502 storage_failed; the next call finishes', async () => {
  const w = world(); seedCopy(w); w.putObject(UID_A, 'logo-two.png'); w.setAddress('');
  w.failNext.storageDelete = 1;
  let r = await call(w); assert.equal(r.status, 502); assert.equal((await body(r)).error, 'storage_failed');
  assert.notEqual(w.profile().biz_logo_copy_url, null, 'the columns still point at the copy');
  assert.equal(w.objectsOf(UID_A).length, 1, 'the other object was deleted, one is left');
  assert.equal(w.log.length, 0, 'clearing writes no log row');
  r = await call(w); assert.equal(r.status, 200); assert.equal((await body(r)).status, 'removed');
  assert.deepEqual(w.objectsOf(UID_A), []); assert.equal(w.profile().biz_logo_copy_url, null);
  const w2 = world(); seedCopy(w2); w2.setAddress(''); w2.failNext.storageList = 1;
  r = await call(w2); assert.equal(r.status, 502); assert.notEqual(w2.profile().biz_logo_copy_url, null, 'a failed list changes nothing');
});

/* ====================== 3. unchanged ====================== */
test('the same source within 30 days with the object still there is "unchanged": no fetch, no DNS, no log row; one HEAD to our own storage', async () => {
  const w = world(); seedCopy(w);
  const r = await call(w); assert.equal(r.status, 200);
  const b = await body(r);
  assert.equal(b.status, 'unchanged'); assert.equal(b.copyUrl, w.profile().biz_logo_copy_url); assert.equal(b.source, ADDR);
  assert.equal(w.webCalls().length, 0, 'nothing outside our own project');
  const heads = w.calls.filter((c) => c.method === 'HEAD'); assert.equal(heads.length, 1, 'one HEAD'); assert.ok(heads[0].url.startsWith(SUPA + '/storage/v1/object/public/business-logos/' + UID_A + '/'), 'to our own storage');
  assert.equal(w.dnsCalls().length, 0); assert.equal(w.log.length, 0);
});
test('A3: a missing object, a bad prefix, a failed HEAD, a different source, a 30-day-old copy all fall through to a fresh download through the limits', async () => {
  const fresh = async (mut) => { const w = world(); seedCopy(w); mut(w); site(w, ADDR, png(41, 20)); const r = await call(w); return { w, r, b: await body(r) }; };
  let x = await fresh((w) => { w.objects.clear(); });
  assert.equal(x.b.status, 'copied', 'object deleted by hand: copied again'); assert.equal(x.w.log.length, 1);
  x = await fresh((w) => { w.profile().biz_logo_copy_url = `${SUPA}/storage/v1/object/public/business-logos/${UID_B}/logo-0123456789abcdef.png`; });
  assert.equal(x.b.status, 'copied'); assert.ok(!x.w.calls.some((c) => c.method === 'HEAD'), 'no HEAD to an address outside the function\'s own folder');
  x = await fresh((w) => { w.profile().biz_logo_copy_url = 'https://evil.example/storage/v1/object/public/business-logos/' + UID_A + '/x.png'; });
  assert.equal(x.b.status, 'copied'); assert.ok(!x.w.calls.some((c) => c.method === 'HEAD'));
  x = await fresh((w) => { w.failNext.storageHead = 1; });
  assert.equal(x.b.status, 'copied', 'a HEAD that fails is not "unchanged"');
  x = await fresh((w) => { w.profile().biz_logo_copy_source = ADDR + 'x'; });
  assert.equal(x.b.status, 'copied');
  x = await fresh((w) => { w.profile().biz_logo_copied_at = new Date(w.clockMs - 30 * 86400000).toISOString(); });
  assert.equal(x.b.status, 'copied', 'exactly 30 days old is fetched again');
  const w = world(); seedCopy(w, { ageMs: 30 * 86400000 - 1000 }); assert.equal((await body(await call(w))).status, 'unchanged', 'a second under 30 days is still fresh');
  x = await fresh((w) => { w.profile().biz_logo_copied_at = null; w.profile().biz_logo_copy_url = null; w.profile().biz_logo_copy_source = null; });
  assert.equal(x.b.status, 'copied');
});
test('"unchanged" compares the RAW stored string: a copy of the trimmed text does not match a stored value with spaces, and vice versa', async () => {
  let w = world(); seedCopy(w, { raw: ADDR }); w.profile().biz_logo_url = ADDR + ' '; site(w, ADDR, png());
  assert.equal((await body(await call(w))).status, 'copied', 'the stored value changed by a space: a new copy');
  w = world(); seedCopy(w, { raw: ' ' + ADDR + ' ' });
  assert.equal((await body(await call(w))).status, 'unchanged');
});

/* ====================== 4. types, bytes, pixels ====================== */
test('each image type is accepted and stored with the SNIFFED type and extension, whatever the other server says', async () => {
  for (const [name, make, mime, ext] of [['png', png, 'image/png', 'png'], ['jpeg', jpeg, 'image/jpeg', 'jpg'], ['gif', gif, 'image/gif', 'gif'], ['webp lossy', webpLossy, 'image/webp', 'webp'], ['webp lossless', webpLossless, 'image/webp', 'webp'], ['webp extended', webpExtended, 'image/webp', 'webp']]) {
    const w = world(); const bytes = make(123, 77, 400);
    w.setAddress(ADDR); site(w, ADDR, bytes, { headers: { 'Content-Type': 'text/plain' } });
    const r = await call(w); assert.equal(r.status, 200, name);
    const b = await body(r); assert.equal(b.status, 'copied', name);
    const up = w.uploads[0];
    assert.equal(up.type, mime, name); assert.equal(up.upsert, 'true'); assert.equal(up.cache, 'max-age=31536000');
    assert.match(up.key, new RegExp(`^${UID_A}/logo-[0-9a-f]{16}\\.${ext}$`), name);
    assert.equal(b.copyUrl, `${SUPA}/storage/v1/object/public/business-logos/${up.key}`);
    assert.equal(b.source, ADDR);
    assert.equal(w.profile().biz_logo_copy_url, b.copyUrl); assert.equal(w.profile().biz_logo_copy_source, ADDR);
    assert.equal(w.profile().biz_logo_copied_at, new Date(w.clockMs).toISOString());
    assert.equal(rowsBy(w, 'ok').length, 1, name);
  }
});
test('the object name is the first 16 hex characters of the SHA-256 of the bytes', async () => {
  const w = world(); const bytes = png(10, 10, 333); await okImport(w, ADDR, bytes);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)); const hex = [...d.subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');
  assert.equal(w.uploads[0].key, `${UID_A}/logo-${hex}.png`);
});
test('SVG, HTML, a ZIP, an empty body and an 11-byte file are not_image (422); a file served as image/png that is really HTML is too; nothing is stored or recorded', async () => {
  const cases = { svg: enc('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect/></svg>'), html: enc('<!doctype html><html><body>Sign in to Google</body></html>'), zip: pad([0x50, 0x4b, 3, 4], 200), empty: new Uint8Array(0), eleven: png().subarray(0, 11), xml: enc('<?xml version="1.0"?><x/>'), random: pad([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], 100) };
  for (const [name, bytes] of Object.entries(cases)) {
    const w = world(); w.setAddress(ADDR); site(w, ADDR, bytes, { headers: { 'Content-Type': 'image/png' } });
    const r = await call(w); assert.equal(r.status, 422, name); assert.equal((await body(r)).error, 'not_image', name);
    assert.equal(w.objects.size, 0); assert.equal(w.profile().biz_logo_copy_url, null);
    assert.equal(w.log[0].status, 'failed'); assert.equal(w.log[0].reason, 'not_image');
  }
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png().subarray(0, 12)); assert.equal((await body(await call(w))).error, 'not_image', '12 bytes with a PNG signature but no size is not_image');
});
test('a small file that declares 5000 x 5000 pixels is too_many_pixels for each type; the side and pixel limits are exact', async () => {
  for (const [name, make] of [['png', png], ['gif', (w, h) => gif(Math.min(w, 65535), Math.min(h, 65535))], ['jpeg', jpeg], ['webp lossless', webpLossless], ['webp extended', webpExtended]]) {
    const w = world(); await okImport(w, ADDR, make(5000, 5000, 200)); const r = await call(world(), {}); void r;
    assert.equal(w.log[0].reason, 'too_many_pixels', name); assert.equal(w.objects.size, 0, name);
  }
  // lossy webp stores 14 bits: 5000 fits
  { const w = world(); const r = await okImport(w, ADDR, webpLossy(5000, 5000, 200)); assert.equal(r.status, 422); assert.equal((await body(r)).error, 'too_many_pixels'); }
  const edge = async (make, wd, ht) => { const w = world(); const r = await okImport(w, ADDR, make(wd, ht, 200)); return { status: r.status, err: r.status === 200 ? null : (await body(r)).error }; };
  for (const make of [png, jpeg, webpLossless, webpExtended]) {
    assert.deepEqual(await edge(make, 4096, 3906), { status: 200, err: null }, '4096 x 3906 = 15,998,976 passes');
    assert.deepEqual(await edge(make, 4096, 3907), { status: 422, err: 'too_many_pixels' }, '4096 x 3907 = 16,003,072 is over 16 million');
    assert.deepEqual(await edge(make, 4097, 1), { status: 422, err: 'too_many_pixels' }, 'a side of 4097');
    assert.deepEqual(await edge(make, 1, 4097), { status: 422, err: 'too_many_pixels' });
    assert.deepEqual(await edge(make, 4096, 1), { status: 200, err: null });
    assert.deepEqual(await edge(make, 1, 1), { status: 200, err: null });
  }
  assert.deepEqual(await edge(png, 0, 10), { status: 422, err: 'not_image' }, 'a zero side cannot be read');
});
test('a body over 1,000,000 bytes stops reading (the reader is cancelled, at most the cap plus one chunk was read); exactly 1,000,000 passes', async () => {
  const chunk = 64 * 1024;
  const mk = (total) => { const all = pad(png(10, 10, 200), total); const chunks = []; for (let i = 0; i < all.length; i += chunk) chunks.push(all.subarray(i, i + chunk)); return chunks; };
  let w = world(); w.setAddress(ADDR); const big = site(w, ADDR, null, { chunks: mk(2_000_000) });
  let r = await call(w); assert.equal(r.status, 413); assert.equal((await body(r)).error, 'too_large');
  assert.equal(big.stats.cancelled, true, 'the reader was cancelled'); assert.ok(big.stats.bytesRead <= 1000000 + chunk, 'read ' + big.stats.bytesRead);
  assert.equal(w.objects.size, 0); assert.equal(w.log[0].reason, 'too_large');
  w = world(); w.setAddress(ADDR); const exact = site(w, ADDR, null, { chunks: mk(1000000) });
  r = await call(w); assert.equal(r.status, 200, 'exactly 1,000,000 bytes is fine'); assert.equal(w.uploads[0].size, 1000000); void exact;
  w = world(); w.setAddress(ADDR); site(w, ADDR, null, { chunks: mk(1000001) });
  r = await call(w); assert.equal(r.status, 413, '1,000,001 is over');
});
test('a declared Content-Length over the cap is refused without reading a byte', async () => {
  const w = world(); w.setAddress(ADDR); const s = site(w, ADDR, png(), { headers: { 'Content-Length': '1000001' } });
  const r = await call(w); assert.equal(r.status, 413);
  assert.equal(s.stats?.reads ?? 0, 0, 'no body read'); assert.equal(s.stats?.cancelled, true);
  const w2 = world(); w2.setAddress(ADDR); site(w2, ADDR, png(), { headers: { 'Content-Length': '1000000' } });
  assert.equal((await call(w2)).status, 200, 'a declared 1000000 is not refused early');
  const w3 = world(); w3.setAddress(ADDR); site(w3, ADDR, png(), { headers: { 'Content-Length': '12' } });   // a lying header: the bytes actually read decide
  assert.equal((await call(w3)).status, 200);
});

test('a valid image of 900,000 bytes copies (above the old 500 KB limit); one of 400,000 bytes still copies', async () => {
  for (const total of [900000, 400000]) {
    const w = world(); w.setAddress(ADDR); site(w, ADDR, pad(png(10, 10, 200), total));
    const r = await call(w); assert.equal(r.status, 200, total + ' bytes copies'); assert.equal(w.uploads[0].size, total);
  }
});

/* ====================== 5. Drive and Dropbox through redirects ====================== */
const DRIVE_LINK = `https://drive.google.com/file/d/${DRIVE_ID}/view?usp=sharing&resourcekey=${RESKEY}`;
const DROPBOX_LINK = `https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=${RLKEY}&st=xyz&dl=0`;
test('Drive: share link -> direct address -> redirect to the usercontent host -> image (copied); the request is plain: manual redirect, identity encoding, no cookie, no caller data', async () => {
  const w = world(); w.host('drive.google.com', ['142.250.80.46']); w.host('drive.usercontent.google.com', ['142.250.80.47']);
  const direct = `https://drive.google.com/uc?export=download&id=${DRIVE_ID}&resourcekey=${RESKEY}`;
  const hop = 'https://drive.usercontent.google.com/download?id=' + DRIVE_ID + '&export=download&confirm=t';
  w.site(direct, { status: 303, headers: { Location: hop } }); site(w, hop, jpeg(300, 100, 500));
  w.setAddress(DRIVE_LINK);
  const r = await call(w); assert.equal(r.status, 200); assert.equal((await body(r)).status, 'copied');
  assert.deepEqual(w.webCalls().map((c) => c.url), [direct, hop]);
  assert.equal((await body(r)).source, DRIVE_LINK, 'the source is the pasted text, not the direct address');
  for (const c of w.webCalls()) {
    assert.equal(c.method, 'GET'); assert.equal(c.redirect, 'manual'); assert.equal(c.headers['accept-encoding'], 'identity'); assert.match(c.headers['user-agent'], /^ChemCalc-LogoImport\/1\.0/);
    assert.equal(c.headers.cookie, undefined); assert.equal(c.headers.authorization, undefined); assert.equal(c.headers.apikey, undefined); assert.equal(c.hasSignal, true);
  }
  assert.ok(w.uploads[0].key.endsWith('.jpg'));
});
test('Dropbox: /scl/fi/ link with rlkey and dl=0 -> dl=1 -> redirect to the dropboxusercontent host -> image (copied)', async () => {
  const w = world(); w.host('www.dropbox.com', ['162.125.1.18']); w.host('uc1234.dl.dropboxusercontent.com', ['162.125.1.15']);
  const direct = `https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=${RLKEY}&st=xyz&dl=1`; const hop = 'https://uc1234.dl.dropboxusercontent.com/cd/0/get/Bx/file?dl=1';
  w.site(direct, { status: 302, headers: { Location: hop } }); site(w, hop, png(64, 64, 900));
  w.setAddress(DROPBOX_LINK);
  const r = await call(w); assert.equal(r.status, 200, JSON.stringify(await body(r)));
  assert.deepEqual(w.webCalls().map((c) => c.url), [direct, hop]);
  assert.equal(w.profile().biz_logo_copy_source, DROPBOX_LINK, 'F2: the filter matched the whole raw value although it contains & and =');
});
test('a folder link is refused (400 folder_link) before any fetch; a Docs link is just an ordinary address that fails the byte check', async () => {
  for (const link of ['https://drive.google.com/drive/folders/' + DRIVE_ID, 'https://www.dropbox.com/sh/abc/xyz?dl=0', 'https://www.dropbox.com/scl/fo/abc/xyz?rlkey=k&dl=0', 'https://drive.google.com/folderview?id=' + DRIVE_ID]) {
    const w = world(); w.setAddress(link); const r = await call(w);
    assert.equal(r.status, 400, link); assert.equal((await body(r)).error, 'folder_link'); assert.equal(w.webCalls().length + w.dnsCalls().length, 0); assert.equal(w.log[0].reason, 'folder_link');
  }
  const w = world(); w.host('docs.google.com', ['142.250.80.46']); const d = `https://docs.google.com/document/d/${DRIVE_ID}/edit`; w.setAddress(d); site(w, d, enc('<html>doc</html>'));
  assert.equal((await body(await call(w))).error, 'not_image');
});

/* ====================== 6. every hop is checked ====================== */
const hopTest = (name, location, setup = () => {}, want = { status: 400, error: 'blocked' }) => test('redirect: ' + name, async () => {
  const w = world(); w.setAddress(ADDR); w.site(ADDR, { status: 302, headers: { Location: location } }); setup(w);
  const r = await call(w); assert.equal(r.status, want.status, name); assert.equal((await body(r)).error, want.error);
  assert.deepEqual(w.webCalls().map((c) => c.url), [ADDR], 'the second address was never requested'); assert.equal(w.objects.size, 0);
});
hopTest('to http is refused', 'http://logos.example.org/b.png', () => {}, { status: 400, error: 'bad_address' });
hopTest('to a private IP literal is refused', 'https://10.0.0.5/b.png');
hopTest('to the metadata address is refused', 'https://169.254.169.254/latest/meta-data/');
hopTest('to a host that resolves to a private address is refused', 'https://rebind.example.org/b.png', (w) => w.host('rebind.example.org', ['10.1.2.3']));
hopTest('to localhost is refused', 'https://localhost/b.png');
hopTest('to a name that resolves to ::1 is refused', 'https://v6.example.org/b.png', (w) => w.host('v6.example.org', ['::1']));
hopTest('to a name that resolves to ::ffff:7f00:1 is refused', 'https://mapped.example.org/b.png', (w) => w.host('mapped.example.org', ['::ffff:7f00:1']));
hopTest('to a name with one private address among public ones is refused', 'https://mixed.example.org/b.png', (w) => w.host('mixed.example.org', ['93.184.216.34', '2606:4700:4700::1111', '192.168.1.1']));
hopTest('that adds a username is refused', 'https://user:pw@logos.example.org/b.png', () => {}, { status: 400, error: 'bad_address' });
hopTest('that changes the port is refused', 'https://logos.example.org:8443/b.png', () => {}, { status: 400, error: 'bad_address' });
hopTest('to a name that does not resolve is refused', 'https://nowhere.example.org/b.png', () => {}, { status: 502, error: 'fetch_failed' });
hopTest('without a Location header is refused', '', () => {}, { status: 502, error: 'site_refused' });
test('a redirect chain of exactly 3 hops works; a 4th hop is refused (fetch_failed, reason redirect_limit) and the 5th address is never requested', async () => {
  const w = world(); const hops = ['https://logos.example.org/h0', 'https://logos.example.org/h1', 'https://logos.example.org/h2', 'https://logos.example.org/h3', 'https://logos.example.org/h4'];
  for (let i = 0; i < 3; i++) w.site(hops[i], { status: [301, 302, 307][i], headers: { Location: i === 2 ? hops[3] : hops[i + 1] } });
  site(w, hops[3], png()); w.setAddress(hops[0]);
  assert.equal((await call(w)).status, 200, '3 hops');
  const w2 = world(); for (let i = 0; i < 4; i++) w2.site(hops[i], { status: 308, headers: { Location: hops[i + 1] } }); site(w2, hops[4], png()); w2.setAddress(hops[0]);
  const r = await call(w2); assert.equal(r.status, 502); assert.equal((await body(r)).error, 'fetch_failed');
  assert.equal(w2.log[0].reason, 'redirect_limit'); assert.equal(w2.webCalls().length, 4); assert.ok(!w2.webCalls().some((c) => c.url === hops[4]));
  const w3 = world(); w3.site(hops[0], { status: 302, headers: { Location: '/relative/b.png' } }); site(w3, 'https://logos.example.org/relative/b.png', png()); w3.setAddress(hops[0]);
  assert.equal((await call(w3)).status, 200, 'a relative Location is resolved against the current address');
});
test('any status but 200 after the hops is site_refused 502 (reason site_status)', async () => {
  for (const status of [204, 301 + 100, 403, 404, 410, 500, 503, 206]) {
    const w = world(); w.setAddress(ADDR); w.site(ADDR, { status, body: png() });
    const r = await call(w); assert.equal(r.status, 502, String(status)); assert.equal((await body(r)).error, 'site_refused'); assert.equal(w.log[0].reason, 'site_status');
  }
  const w = world(); w.setAddress(ADDR); w.site(ADDR, { rejectWith: Object.assign(new Error(`connect ECONNREFUSED ${SECRET_HOST} ?rlkey=${RLKEY}`), { name: 'TypeError' }) });
  const r = await call(w); assert.equal(r.status, 502); assert.equal((await body(r)).error, 'fetch_failed'); assert.equal(w.log[0].reason, 'fetch_refused');
});

/* ====================== 7. refused before any fetch ====================== */
test('every spelling of a local or numeric address is refused (400) before any DNS lookup or fetch; the attempt is still logged and counted', async () => {
  for (const s of SPELLINGS) {
    const w = world(); w.setAddress(s); const r = await call(w);
    assert.equal(r.status, 400, s); assert.ok(['blocked', 'bad_address'].includes((await body(r)).error), s);
    assert.equal(w.webCalls().length + w.dnsCalls().length, 0, s); assert.equal(w.log.length, 1); assert.equal(w.log[0].status, 'failed');
  }
  for (const s of ['http://logos.example.org/a.png', 'ftp://logos.example.org/a.png', 'javascript:alert(1)', 'logos.example.org/a.png', 'https://u:p@logos.example.org/a.png', 'https://logos.example.org:8443/a.png', 'https://logos.example.org/' + 'a'.repeat(2000)]) {
    const w = world(); w.setAddress(s); const r = await call(w); assert.equal(r.status, 400, s); assert.equal((await body(r)).error, 'bad_address'); assert.equal(w.webCalls().length + w.dnsCalls().length, 0);
  }
  const w = world(); w.setAddress(' ' + 'https://logos.example.org/' + 'a'.repeat(1990) + '   '.repeat(10)); const r = await call(w); assert.equal((await body(r)).error, 'bad_address', 'a stored value longer than the column allows is refused');
});

/* ====================== 8. DNS ====================== */
test('a DNS error, an empty answer and a name with a private address among public ones refuse; a good answer passes; nothing is fetched on a refusal', async () => {
  let w = world(); w.setAddress(ADDR); w.host('logos.example.org', new Error(`ESERVFAIL ${SECRET_HOST} ${RLKEY}`));
  let r = await call(w); assert.equal(r.status, 502); assert.equal((await body(r)).error, 'fetch_failed'); assert.equal(w.log[0].reason, 'dns_unavailable'); assert.equal(w.webCalls().length, 0);
  w = world(); w.setAddress(ADDR); w.host('logos.example.org', []);
  r = await call(w); assert.equal(r.status, 502); assert.equal(w.log[0].reason, 'dns_unavailable');
  w = world(); w.setAddress(ADDR); w.host('logos.example.org', ['93.184.216.34', '10.0.0.7']); site(w, ADDR, png());
  r = await call(w); assert.equal(r.status, 400); assert.equal((await body(r)).error, 'blocked'); assert.equal(w.webCalls().length, 0);
  w = world(); w.setAddress(ADDR); w.host('logos.example.org', ['2606:4700:4700::1111', '93.184.216.34']); site(w, ADDR, png());
  assert.equal((await call(w)).status, 200);
  w = world(); w.setAddress(ADDR); w.host('logos.example.org', ['not-an-ip']); site(w, ADDR, png());
  assert.equal((await call(w)).status, 400, 'an unparsable answer is refused');
});

/* ====================== 9. the one deadline ====================== */
test('the deadline (fake timer) fires during DNS, during headers and during the body: each is 502 fetch_failed with reason timeout, nothing stored', async () => {
  const run = async (setup) => { const w = world(); w.setAddress(ADDR); setup(w); const p = call(w); await new Promise((r) => setTimeout(r, 30)); w.fireDeadline(); const r = await p; return { w, r }; };
  let { w, r } = await run((w) => w.host('logos.example.org', 'hang'));
  assert.equal(r.status, 502); assert.equal((await body(r)).error, 'fetch_failed'); assert.equal(w.log[0].reason, 'timeout'); assert.equal(w.webCalls().length, 0);
  ({ w, r } = await run((w) => site(w, ADDR, png(), { hang: 'headers' })));
  assert.equal(r.status, 502); assert.equal(w.log[0].reason, 'timeout'); assert.equal(w.webCalls().length, 1);
  const chunks = [png(10, 10, 100)];
  ({ w, r } = await run((w) => site(w, ADDR, null, { chunks, hang: 'body' })));
  assert.equal(r.status, 502); assert.equal(w.log[0].reason, 'timeout'); assert.equal(w.objects.size, 0);
  ({ w, r } = await run((w) => { w.site(ADDR, { status: 302, headers: { Location: 'https://slow.example.org/b' } }); w.host('slow.example.org', ['93.184.216.40']); site(w, 'https://slow.example.org/b', png(), { hang: 'headers' }); }));
  assert.equal(r.status, 502); assert.equal(w.log[0].reason, 'timeout', 'one deadline covers every redirect hop');
});
test('ONE timer of FETCH_TIMEOUT_MS is started per import, one AbortSignal goes to every fetch, and the timer is cleared when the download ends', async () => {
  const w = world(); w.setAddress(ADDR); w.site(ADDR, { status: 302, headers: { Location: 'https://logos.example.org/b' } }); site(w, 'https://logos.example.org/b', png());
  assert.equal((await call(w)).status, 200);
  const t = w.timers.filter((x) => x.ms === H.FETCH_TIMEOUT_MS); assert.equal(t.length, 1); assert.equal(t[0].cleared, true);
  assert.equal(H.FETCH_TIMEOUT_MS, 10000);
});
test('without injected timers the handler uses the real ones (the default Deps carry no bypass of any kind)', async () => {
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png());
  const d = { env: ENV, fetch: w.fetch, resolveHost: w.resolveHost };
  assert.deepEqual(Object.keys(d).sort(), ['env', 'fetch', 'resolveHost']);
  const r = await call(w, { deps: d }); assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(H).filter((k) => /bypass|insecure|unsafe|test/i.test(k)), [], 'no exported bypass');
});

/* ====================== 10. limits ====================== */
test('3 imports in a minute pass, the 4th is 429 limit with no fetch or DNS and its row marked limited; a minute later it passes', async () => {
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png());
  for (let i = 0; i < 3; i++) { assert.equal((await call(w)).status, 200, 'import ' + (i + 1)); w.profile().biz_logo_copy_url = null; w.profile().biz_logo_copy_source = null; w.profile().biz_logo_copied_at = null; w.advance(1000); }
  const calls = w.calls.length;
  const r = await call(w); assert.equal(r.status, 429); const b = await body(r); assert.equal(b.error, 'limit'); assert.equal(b.message, 'Too many logo copies just now. Wait a minute and try again.');
  assert.equal(w.calls.slice(calls).filter((c) => c.kind === 'dns' || (c.kind === 'fetch' && !c.url.startsWith(SUPA))).length, 0);
  assert.equal(w.log.length, 4); assert.equal(w.log[3].status, 'limited'); assert.equal(w.log[3].reason, 'limited_minute');
  w.advance(61000); assert.equal((await call(w)).status, 200);
});
test('20 imports in 24 hours pass (the 20th), the 21st is 429 limit_day with its sentence; the per-minute window is not involved', async () => {
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png());
  const seed = (n, status = 'ok') => { for (let i = 0; i < n; i++) w.log.push({ id: `s${w.log.length}`, user_id: UID_A, status, reason: null, created_at: new Date(w.clockMs - 3 * 3600000 - i * 60000 * 20).toISOString() }); };
  seed(19); assert.equal((await call(w)).status, 200, 'the 20th passes');
  w.profile().biz_logo_copy_url = null; w.profile().biz_logo_copy_source = null; w.profile().biz_logo_copied_at = null;
  w.advance(61000);
  const r = await call(w); assert.equal(r.status, 429); const b = await body(r); assert.equal(b.error, 'limit_day'); assert.equal(b.message, 'You have reached the daily limit for copying logos. Your logo still prints.');
  assert.equal(w.log[w.log.length - 1].status, 'limited'); assert.equal(w.log[w.log.length - 1].reason, 'limited_day');
  w.advance(86400000); w.log = w.log.filter((x) => x.status === 'limited'); assert.equal((await call(w)).status, 200, 'a day later it passes again');
});
test('the 24-hour window is exact (a row 500 ms inside counts, 500 ms outside does not) and the per-user read asks for 100 rows of the statuses that count', async () => {
  const mk = (insideMs) => { const w = world(); w.setAddress(ADDR); site(w, ADDR, png()); for (let i = 0; i < 20; i++) w.log.push({ id: 'b' + i, user_id: UID_A, status: 'ok', reason: null, created_at: new Date(w.clockMs - (i === 0 ? 86400000 - insideMs : 3600000 + i * 60000 * 5)).toISOString() }); return w; };
  let w = mk(500); assert.equal((await call(w)).status, 429, 'the row 500 ms inside the window counts: 20 + the new one is over');
  w = mk(-500); assert.equal((await call(w)).status, 200, 'the row 500 ms outside does not count');
  const reads = w.calls.filter((c) => c.kind === 'fetch' && c.url.includes('/rest/v1/logo_import_log') && c.url.includes('user_id=eq.'));
  assert.ok(reads.length >= 1); for (const r of reads) { const q = decodeURIComponent(r.url); assert.match(q, /status=in\.\(started,ok,failed\)/); assert.match(q, /limit=100(&|$)/); }
});
test('a refused address and a failed attempt count toward both limits; a limited row never counts', async () => {
  const w = world(); w.setAddress('https://127.0.0.1/a.png');
  for (let i = 0; i < 3; i++) { assert.equal((await call(w)).status, 400); w.advance(500); }
  assert.equal((await call(w)).status, 429, 'three refused addresses used the minute');
  const w2 = world(); w2.setAddress(ADDR); w2.site(ADDR, { status: 500, body: png() });
  for (let i = 0; i < 3; i++) { assert.equal((await call(w2)).status, 502); w2.advance(500); }
  assert.equal((await call(w2)).status, 429, 'three failed downloads used the minute');
  const w3 = world(); w3.setAddress(ADDR); site(w3, ADDR, png());
  for (let i = 0; i < 100; i++) w3.log.push({ id: 'l' + i, user_id: UID_A, status: 'limited', reason: 'limited_minute', created_at: new Date(w3.clockMs - 1000 - i * 100).toISOString() });
  assert.equal((await call(w3)).status, 200, 'limited rows never count');
  const w4 = world(); w4.setAddress(ADDR); site(w4, ADDR, png()); w4.log.push({ id: 'x', user_id: UID_B, status: 'ok', created_at: new Date(w4.clockMs - 1000).toISOString() });
  for (let i = 0; i < 4; i++) w4.log.push({ id: 'y' + i, user_id: UID_B, status: 'ok', created_at: new Date(w4.clockMs - 1000).toISOString() });
  assert.equal((await call(w4)).status, 200, 'another user\'s rows do not count');
});
test('the log row exists BEFORE the first DNS lookup or fetch; an insert failure is 503 db_unavailable and nothing is fetched', async () => {
  const w = world(); await okImport(w);
  const first = w.events.findIndex((e) => e.kind === 'dns' || e.kind === 'web'); const insert = w.events.findIndex((e) => e.kind === 'logInsert');
  assert.ok(insert >= 0 && first > insert, 'insert before the first outbound call'); assert.ok(w.events[first].logRows >= 1);
  const w2 = world(); w2.setAddress(ADDR); site(w2, ADDR, png()); w2.failNext.logInsert = 1;
  const r = await call(w2); assert.equal(r.status, 503); assert.equal((await body(r)).error, 'db_unavailable'); assert.equal(w2.webCalls().length + w2.dnsCalls().length, 0);
});
test('RACE: 8 simultaneous imports from one user: at most 3 reach the network', async () => {
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png());
  const rs = await Promise.all(Array.from({ length: 8 }, () => call(w)));
  const codes = rs.map((r) => r.status); assert.ok(codes.filter((c) => c === 429).length >= 5, codes.join()); assert.ok(w.webCalls().length <= 3, 'network calls ' + w.webCalls().length);
});

/* ====================== 11. the log row and its outcome ====================== */
test('the row is marked ok on success and failed with a fixed reason otherwise; rows older than 90 days are deleted after the request', async () => {
  const w = world(); w.log.push({ id: 'old', user_id: UID_B, status: 'ok', reason: null, created_at: new Date(w.clockMs - 90.5 * 86400000).toISOString() }, { id: 'edge', user_id: UID_B, status: 'ok', reason: null, created_at: new Date(w.clockMs - 89.5 * 86400000).toISOString() });
  await okImport(w); assert.deepEqual(w.log.map((r) => r.id).includes('old'), false); assert.ok(w.log.some((r) => r.id === 'edge'));
  assert.deepEqual(w.log.filter((r) => r.user_id === UID_A).map((r) => [r.status, r.reason]), [['ok', null]]);
  const w2 = world(); w2.setAddress(ADDR); w2.site(ADDR, { status: 404, body: png() }); await call(w2); assert.deepEqual([w2.log[0].status, w2.log[0].reason], ['failed', 'site_status']);
});

/* ====================== 12. storing and recording ====================== */
test('two different addresses serving identical bytes: the second import keeps the copy in place and prunes nothing it needs', async () => {
  const w = world(); const bytes = png(33, 22, 400);
  await okImport(w, ADDR, bytes); const first = w.uploads[0].key; w.advance(200000);
  const addr2 = 'https://logos.example.org/other/logo2.png'; w.advance(61000);
  const r = await okImport(w, addr2, bytes); assert.equal(r.status, 200);
  assert.equal(w.uploads[1].key, first, 'the same bytes are the same path'); assert.deepEqual(w.objectsOf(), [first.slice(UID_A.length + 1)], 'the object is still there');
  assert.equal(w.profile().biz_logo_copy_source, addr2); assert.equal(w.profile().biz_logo_copy_url, `${SUPA}/storage/v1/object/public/business-logos/${first}`);
  assert.ok(!(w.deleted || []).includes(first), 'it was never deleted');
});
test('changed while running: the conditional write matches zero rows, the object just written is deleted (unless it is the profile\'s current copy), and the answer is 409 changed', async () => {
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png(30, 30, 300));
  w.beforePatch = () => { w.profile().biz_logo_url = 'https://logos.example.org/new.png'; w.beforePatch = null; };
  const r = await call(w); assert.equal(r.status, 409); const b = await body(r); assert.equal(b.error, 'changed'); assert.equal(b.message, 'Your logo address changed while it was being copied. Save again to copy the new one.');
  assert.deepEqual(w.objectsOf(), [], 'the uploaded object was removed'); assert.equal(w.profile().biz_logo_copy_url, null); assert.equal(w.log[0].reason, 'changed');
  // the user cleared the address: same
  const w2 = world(); w2.setAddress(ADDR); site(w2, ADDR, png(30, 30, 300)); w2.beforePatch = () => { w2.profile().biz_logo_url = ''; w2.beforePatch = null; };
  assert.equal((await call(w2)).status, 409); assert.deepEqual(w2.objectsOf(), []);
  // the profile now points at this very object (a parallel import of identical bytes won): it stays
  const w3 = world(); w3.setAddress(ADDR); site(w3, ADDR, png(30, 30, 300));
  w3.beforePatch = () => { w3.profile().biz_logo_url = 'https://logos.example.org/elsewhere.png'; const key = [...w3.objects.keys()][0]; w3.profile().biz_logo_copy_url = `${SUPA}/storage/v1/object/public/business-logos/${key}`; w3.profile().biz_logo_copy_source = 'https://logos.example.org/elsewhere.png'; w3.profile().biz_logo_copied_at = new Date(w3.clockMs).toISOString(); w3.beforePatch = null; };
  assert.equal((await call(w3)).status, 409); assert.equal(w3.objectsOf().length, 1, 'the object the profile points to is kept');
  // A2: a failed re-read deletes NOTHING
  const w4 = world(); w4.setAddress(ADDR); site(w4, ADDR, png(30, 30, 300));
  w4.beforePatch = () => { w4.profile().biz_logo_url = 'https://logos.example.org/new.png'; w4.failNext.profilesRead = 1; w4.beforePatch = null; };
  assert.equal((await call(w4)).status, 409); assert.equal(w4.objectsOf().length, 1, 'a failed re-read: delete nothing');
});
test('prune: every other object in the folder is removed and the new one kept; objects younger than 120 s are skipped; a failed prune delete does not fail the request', async () => {
  const w = world(); w.putObject(UID_A, 'logo-old1.png', png(), 3600000); w.putObject(UID_A, 'logo-old2.gif', gif(), 7200000); w.putObject(UID_A, 'logo-young.png', png(), 119000); w.putObject(UID_A, 'logo-edge.png', png(), 120000); w.putObject(UID_B, 'logo-b.png');
  const r = await okImport(w); assert.equal(r.status, 200);
  const left = w.objectsOf(); assert.ok(left.includes('logo-young.png'), 'younger than 120 s is skipped'); assert.ok(!left.includes('logo-old1.png')); assert.ok(!left.includes('logo-old2.gif')); assert.ok(!left.includes('logo-edge.png'), 'exactly 120 s is old enough');
  assert.ok(left.includes(w.uploads[0].key.slice(UID_A.length + 1)), 'the new object stays'); assert.deepEqual(w.objectsOf(UID_B), ['logo-b.png']);
  const w2 = world(); w2.putObject(UID_A, 'logo-old1.png', png(), 3600000); w2.failNext.storageDelete = 1;
  const r2 = await okImport(w2); assert.equal(r2.status, 200, 'the request still succeeds'); assert.equal(w2.log[0].status, 'ok'); assert.equal(w2.log[0].reason, 'storage_failed');
  assert.ok(w2.profile().biz_logo_copy_url);
});
test('storage upload failure is 502 storage_failed and nothing is recorded; a profile write failure is 503 db_unavailable', async () => {
  const w = world(); w.failNext.storageUpload = 1; const r = await okImport(w); assert.equal(r.status, 502); assert.equal((await body(r)).error, 'storage_failed'); assert.equal(w.profile().biz_logo_copy_url, null); assert.equal(w.log[0].reason, 'storage_failed');
  const w2 = world(); w2.setAddress(ADDR); site(w2, ADDR, png()); w2.failNext.profilesWrite = 1;
  const r2 = await call(w2); assert.equal(r2.status, 503); assert.equal((await body(r2)).error, 'db_unavailable'); assert.equal(w2.log[0].reason, 'db_failed');
});
test('F2: the conditional write matches the WHOLE raw value, whatever characters it holds (the fake decodes the query exactly once, as PostgREST does)', async () => {
  const raws = [
    `https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=${RLKEY}&st=xyz&dl=0`, DRIVE_LINK,
    'https://logos.example.org/a/b.png?x=1=2&y=a+b&z=%20&q=a,b#frag', 'https://logos.example.org/a b/logo name.png', 'https://logos.example.org/café/logo.png?n=ü',
    'https://logos.example.org/a.png?x=%25&y=100%', 'https://logos.example.org/a.png?plus=a+b&amp=%26', '  https://logos.example.org/ws.png  ', '\thttps://logos.example.org/t.png\n',
  ];
  for (const raw of raws) {
    const w = world(); w.host('www.dropbox.com', ['162.125.1.18']); w.host('drive.google.com', ['142.250.80.46']); w.host('drive.usercontent.google.com', ['142.250.80.47']);
    w.setAddress(raw);
    let target; try { target = H.checkAddress(H.directAddress(raw.trim())).href; } catch (e) { assert.fail('unexpected refusal for ' + raw + ' ' + e.code); }
    if (target.startsWith('https://drive.google.com/uc')) { const hop = 'https://drive.usercontent.google.com/x'; w.site(target, { status: 302, headers: { Location: hop } }); site(w, hop, png()); } else site(w, target, png());
    const r = await call(w); assert.equal(r.status, 200, JSON.stringify(raw) + ' ' + JSON.stringify(await body(r)));
    assert.equal(w.profile().biz_logo_copy_source, raw, 'recorded exactly as stored: ' + JSON.stringify(raw));
    assert.equal((await body(r)).source, raw);
  }
});
test('the fake PostgREST is faithful: an UNENCODED filter value with & would not match (so the encoding in the handler is what makes the test above pass)', async () => {
  const w = world(); w.setAddress('https://a.example/x?y=1&z=2');
  await assert.rejects(() => w.fetch(`${SUPA}/rest/v1/profiles?id=eq.${UID_A}&biz_logo_url=eq.https://a.example/x?y=1&z=2&select=id`, { method: 'GET' }), /unsupported filter z=2/, 'the unencoded & splits the value (the real one answers 400)');
  const res2 = await w.fetch(`${SUPA}/rest/v1/profiles?id=eq.${UID_A}&biz_logo_url=eq.${encodeURIComponent('https://a.example/x?y=1&z=2')}&select=id`, { method: 'GET' });
  assert.equal((await res2.json()).length, 1);
});

/* ====================== 13. CORS, methods, headers, config ====================== */
test('CORS only for the two origins; OPTIONS answers 204; any other method is 405; Cache-Control is no-store on every answer', async () => {
  const w = world();
  for (const origin of ['https://chemcalc.co', 'https://testing.chemcalc.co']) { const r = await call(w, { method: 'OPTIONS', origin }); assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), origin); }
  for (const origin of ['https://evil.example', 'https://chemcalc.co.evil.example', 'http://chemcalc.co', 'null']) { const r = await call(w, { method: 'OPTIONS', origin }); assert.equal(r.headers.get('access-control-allow-origin'), null, origin); }
  const r = await call(w, { origin: 'https://evil.example' }); assert.equal(r.headers.get('access-control-allow-origin'), null);
  for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) { const m = await call(w, { method }); assert.equal(m.status, 405, method); assert.equal((await body(m)).error, 'method'); assert.equal(m.headers.get('cache-control'), 'no-store'); }
  const ok = await okImport(world()); assert.equal(ok.headers.get('cache-control'), 'no-store');
  const err = await call(world(), { token: null }); assert.equal(err.headers.get('cache-control'), 'no-store');
  const w2 = world(); seedCopy(w2); assert.equal((await call(w2)).headers.get('cache-control'), 'no-store');
});
test('a missing environment value is 500 config and nothing is called', async () => {
  for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
    const w = world(); w.setAddress(ADDR); const r = await call(w, { deps: w.deps({ env: { ...ENV, [key]: '' } }) });
    assert.equal(r.status, 500); assert.equal((await body(r)).error, 'config'); assert.equal(w.calls.length, 0);
  }
});
test('every error answer has the shape { error, message } with the fixed sentence of the table (never server text)', async () => {
  const sentences = { bad_address: 'That logo address is not a web address we can use. It must start with https://.', blocked: 'ChemCalc cannot download from that address.', folder_link: 'That is a folder link. Paste the link to the logo file itself.',
    fetch_failed: 'ChemCalc could not download that address. Check the link and try again.', site_refused: 'That website would not let ChemCalc download the image. If it is in Google Drive or Dropbox, set sharing to "Anyone with the link" and paste that link.',
    not_image: 'That link does not open a PNG, JPEG, GIF or WebP picture. If it is in Google Drive or Dropbox, set sharing to "Anyone with the link" and paste that link.', too_large: 'That image is bigger than 1 MB.',
    too_many_pixels: 'That image has too many pixels. Use one that is 4096 pixels or less on each side and no more than 16 million pixels in total.', storage_failed: 'ChemCalc could not save the copy. Please try again.' };
  const status = { bad_address: 400, blocked: 400, folder_link: 400, fetch_failed: 502, site_refused: 502, not_image: 422, too_large: 413, too_many_pixels: 422, storage_failed: 502 };
  for (const [code, s] of Object.entries(sentences)) { const e = new H.HttpError(code); assert.equal(e.message, s); assert.equal(e.status, status[code]); }
  const w = world(); w.setAddress(ADDR); w.site(ADDR, { rejectWith: new Error(`ECONNREFUSED ${SECRET_HOST} ${RLKEY}`) });
  const r = await call(w); const b = await body(r); assert.deepEqual(Object.keys(b).sort(), ['error', 'message']); assert.ok(!JSON.stringify(b).includes(SECRET_HOST));
});

/* ---- A4: every fake network and storage REJECTION carries the address, the host and distinctive token strings ---- */
test('network-level rejections from storage, the database and the profile read (each carrying the address, host and tokens) give the fixed answers and leak nothing', async () => {
  const dirty = (what) => Object.assign(new Error(`${what} failed for https://${SECRET_HOST}/logo.png?rlkey=${RLKEY}&resourcekey=${RESKEY} user ${UID_A} path ${UID_A}/logo-0123456789abcdef.png Bearer eyJserviceRoleKeyForTests`), { name: 'TypeError' });
  const cases = [
    ['storage upload', (u, i) => u.includes('/storage/v1/object/business-logos/') && i.method === 'POST' && !u.includes('/list/'), 502, 'storage_failed', ADDR],
    ['storage list', (u) => u.includes('/storage/v1/object/list/'), 502, 'storage_failed', ADDR, 'prune'],
    ['storage delete (clearing)', (u, i) => i.method === 'DELETE' && u.includes('/storage/v1/'), 502, 'storage_failed', ''],
    ['profile write', (u, i) => u.includes('/rest/v1/profiles') && i.method === 'PATCH', 503, 'db_unavailable', ADDR],
    ['log insert', (u, i) => u.includes('/rest/v1/logo_import_log') && i.method === 'POST', 503, 'db_unavailable', ADDR],
    ['log read', (u, i) => u.includes('/rest/v1/logo_import_log') && (i.method || 'GET') === 'GET', 503, 'db_unavailable', ADDR],
    ['profile read', (u, i) => u.includes('/rest/v1/profiles') && (i.method || 'GET') === 'GET', 403, 'pro_check_failed', ADDR],
    ['auth', (u) => u.includes('/auth/v1/user'), 503, 'auth_unavailable', ADDR],
  ];
  for (const [name, match, status, code, addr, prune] of cases) {
    const w = world(); if (addr === '') { seedCopy(w); w.setAddress(''); } else { w.setAddress(addr); site(w, addr, png()); }
    w.throwOn = [{ match, error: dirty(name) }];
    const r = await call(w); const b = await body(r);
    if (prune) { assert.equal(r.status, 200, name + ': a failed prune listing does not fail the import'); continue; }
    assert.equal(r.status, status, name); assert.equal(b.error, code, name); assert.ok(!JSON.stringify(b).includes(SECRET_HOST) && !JSON.stringify(b).includes(RLKEY), name + ': the answer carries none of it');
  }
  // the web fetch itself rejecting, and the redirect fetch, and the HEAD of the unchanged check
  const w = world(); w.setAddress(ADDR); site(w, ADDR, png()); w.throwOn = [{ match: (u) => u === ADDR, error: dirty('web') }];
  assert.equal((await call(w)).status, 502);
  const w2 = world(); seedCopy(w2); site(w2, ADDR, png()); w2.throwOn = [{ match: (u, i) => i.method === 'HEAD', error: dirty('head') }];
  assert.equal((await body(await call(w2))).status, 'copied');
  const w3 = world(); w3.setAddress(ADDR); site(w3, ADDR, png()); w3.host('logos.example.org', dirty('dns'));
  assert.equal((await call(w3)).status, 502);
});

/* ====================== 14. nothing sensitive reaches any output (keep LAST) ====================== */
test('ZZ every fixed reason in every log row is on the list; ALL console output of the whole run holds no address, token, host, user id, object path or key', async () => {
  const reasons = new Set(H.REASONS);
  for (const w of worlds) for (const r of w.log) if (r.reason) assert.ok(reasons.has(r.reason), 'reason ' + r.reason);
  const text = captured.map((l) => l.replace(/^logo-import: /, '')).join('\n');
  assert.ok(captured.length > 20, 'the run did log (' + captured.length + ' lines)');
  for (const needle of [SECRET_HOST, RLKEY, RESKEY, DRIVE_ID, 'logos.example.org', 'dropbox', 'drive.google', UID_A, UID_B, 'logo-', 'rlkey', 'resourcekey', 'eyJservice', 'eyJanon', 'tokA', 'Bearer', 'http', '.png', 'business-logos', '/storage/'])
    assert.ok(!text.toLowerCase().includes(needle.toLowerCase()), 'console output contains ' + needle + ':\n' + captured.filter((l) => l.toLowerCase().includes(needle.toLowerCase())).slice(0, 3).join('\n'));
  assert.ok(captured.every((l) => l.length < 400), 'every line is short');
  assert.ok(captured.every((l) => /^logo-import: /.test(l)), 'every line is one of the function\'s own lines');
});
