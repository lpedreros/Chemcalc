// S1 (second file): the image header table, the pixel boundary, the one-minute boundary, and the cases where a refusal is the only thing standing between a bad response and a good-looking body.
//   node --test tools/verify/logo_import_extra.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, ENV, SUPA, UID_A, png, gif, webpLossy, webpLossless, webpExtended, pad, enc } from './logo_import_fakes.mjs';

const H = await import(process.env.LOGO_IMPORT_HANDLER ? (await import('node:url')).pathToFileURL(process.env.LOGO_IMPORT_HANDLER).href : new URL('../../supabase/functions/logo-import/handler.ts', import.meta.url).href);
const FN = SUPA + '/functions/v1/logo-import';
const ADDR = 'https://logos.example.org/a/logo.png';
const call = async (w, deps) => H.handle(new Request(FN, { method: 'POST', headers: { Origin: 'https://chemcalc.co', Authorization: 'Bearer tokA' } }), deps ?? w.deps());
const world = () => { const w = createWorld(); w.setAddress(ADDR); w.site(ADDR, { status: 200, headers: { 'Content-Type': 'image/png' }, body: png() }); w.host('logos.example.org', ['93.184.216.34']); return w; };
const body = (r) => r.clone().json();
const refuses = (bytes, code = 'not_image') => assert.throws(() => H.inspectImage(bytes), (e) => e instanceof H.HttpError && e.code === code, code);
const sizeOf = (b) => { const i = H.inspectImage(b); return [i.width, i.height]; };

/* ---- the sniff, byte by byte ---- */
test('every byte of every signature matters', () => {
  const good = { png: png(), gif87: pad([...enc('GIF87a'), 40, 0, 20, 0, 0, 0], 40), gif89: gif(), webp: webpLossy() };
  assert.equal(H.inspectImage(good.gif87).type, 'gif', 'GIF87a is a GIF');
  assert.equal(H.inspectImage(good.gif89).type, 'gif');
  const sig = { png: 8, gif87: 6, gif89: 6, webp: 12 };
  for (const [k, n] of Object.entries(sig)) for (let i = 0; i < n; i++) {
    if (k === 'webp' && i >= 4 && i < 8) continue;   // the RIFF size field is not a signature
    const bad = Uint8Array.from(good[k]); bad[i] ^= 0x20; refuses(bad);
  }
  const j = pad([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 20, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1], 40);
  assert.equal(H.inspectImage(j).type, 'jpeg');
  for (let i = 0; i < 3; i++) { const bad = Uint8Array.from(j); bad[i] ^= 0x20; refuses(bad); }
});
test('fewer than 12 bytes is never an image, even a complete GIF header; a long text with VP8X at offset 12 is not a WebP', () => {
  refuses(pad([...enc('GIF89a'), 40, 0, 20, 0], 10)); refuses(pad([...enc('GIF89a'), 40, 0, 20, 0], 11));
  assert.deepEqual(sizeOf(pad([...enc('GIF89a'), 40, 0, 20, 0], 12)), [40, 20]);
  const fake = pad([...enc('hello world!'), ...enc('VP8X'), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 40);
  refuses(fake);
});

/* ---- sizes read from the headers ---- */
const PAIRS = [[1, 1], [2, 3], [3, 2], [40, 20], [101, 77], [291, 564], [564, 291], [1000, 4000], [4000, 1000], [4096, 3906], [3906, 4096], [255, 256], [256, 255], [257, 1025], [4095, 7]];
test('PNG, GIF, lossy, lossless and extended WebP read width and height exactly, including odd and multi-byte values', () => {
  for (const [w, h] of PAIRS) {
    assert.deepEqual(sizeOf(png(w, h)), [w, h], `png ${w}x${h}`);
    assert.deepEqual(sizeOf(png(w, h).subarray(0, 24)), [w, h], `png ${w}x${h} exactly 24 bytes`);
    assert.deepEqual(sizeOf(gif(w, h, 12)), [w, h], `gif ${w}x${h}`);
    assert.deepEqual(sizeOf(webpLossy(w, h, 30)), [w, h], `lossy ${w}x${h} at the smallest length`);
    assert.deepEqual(sizeOf(webpLossless(w, h, 30)), [w, h], `lossless ${w}x${h}`);
    assert.deepEqual(sizeOf(webpExtended(w, h, 30)), [w, h], `extended ${w}x${h}`);
  }
});
test('the scale bits above the 14-bit size of a lossy WebP are ignored', () => {
  const b = webpLossy(101, 77, 40); b[27] |= 0xC0; b[29] |= 0x80; assert.deepEqual(sizeOf(b), [101, 77]);
});
test('a PNG shorter than 24 bytes and a WebP shorter than 30 are not readable, whatever they claim', () => {
  refuses(png(40, 20, 23).subarray(0, 23)); refuses(webpExtended(40, 20, 30).subarray(0, 29)); refuses(webpLossy(40, 20, 30).subarray(0, 29)); refuses(webpLossless(40, 20, 30).subarray(0, 29));
});
test('a lossless WebP needs its 0x2F signature byte', () => { const b = webpLossless(40, 20, 40); b[20] = 0x2E; refuses(b); });

/* ---- JPEG: the marker walk ---- */
const seg = (m, payload = []) => [0xff, m, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload];
const sof = (m, w, h) => seg(m, [8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
const jp = (parts, total = 40) => pad([0xff, 0xd8, ...parts.flat()], total);
test('every start-of-frame marker is read, and the three look-alikes (DHT C4, JPG C8, DAC CC) are skipped', () => {
  for (let m = 0xc0; m <= 0xcf; m++) {
    if ([0xc4, 0xc8, 0xcc].includes(m)) {
      assert.deepEqual(sizeOf(jp([seg(m, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), sof(0xc0, 321, 123)])), [321, 123], 'marker ' + m.toString(16) + ' is skipped');
    } else assert.deepEqual(sizeOf(jp([sof(m, 321, 123)])), [321, 123], 'marker ' + m.toString(16) + ' is a frame');
  }
  assert.deepEqual(sizeOf(jp([seg(0xbf, [1, 2]), sof(0xc0, 50, 60)])), [50, 60], 'BF is not a frame');
});
test('markers without a length (01, D0..D8) are stepped over; D9 and DA before a frame end the search', () => {
  for (const m of [0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8]) assert.deepEqual(sizeOf(jp([[0xff, m], sof(0xc0, 70, 80)])), [70, 80], 'marker ' + m.toString(16));
  assert.deepEqual(sizeOf(jp([[0xff, 0xd0, 0xff, 0xd1, 0xff, 0xd2, 0xff, 0xd3, 0xff, 0xd4, 0xff, 0xd5, 0xff, 0xd6, 0xff, 0xd7], sof(0xc0, 71, 81)])), [71, 81]);
  for (const m of [0xd9, 0xda]) refuses(jp([[0xff, m, 0, 2], sof(0xc0, 70, 80)]));
});
test('a segment length of 2 is an empty segment, 1 and 0 end the search', () => {
  assert.deepEqual(sizeOf(jp([seg(0xe1, []), sof(0xc0, 33, 44)])), [33, 44]);
  refuses(jp([[0xff, 0xe1, 0, 1], sof(0xc0, 33, 44)])); refuses(jp([[0xff, 0xe1, 0, 0], sof(0xc0, 33, 44)]));
});
test('a frame header cut one byte short is not read; one with exactly enough bytes is', () => {
  const whole = jp([seg(0xe0, []), sof(0xc0, 301, 202)]);   // the width ends at index 14
  assert.deepEqual(sizeOf(whole.subarray(0, 15)), [301, 202]);
  refuses(whole.subarray(0, 14));
});

/* ---- pixels ---- */
test('4000 x 4000 (exactly 16,000,000 pixels) is accepted and one more row is refused', () => {
  assert.deepEqual(sizeOf(png(4000, 4000)), [4000, 4000]);
  refuses(png(4000, 4001), 'too_many_pixels'); refuses(png(4001, 4000), 'too_many_pixels');
  assert.deepEqual(sizeOf(png(4096, 3906)), [4096, 3906]);
});

/* ---- the clock windows ---- */
test('the one-minute window is exact: a row 500 ms inside it counts, one 500 ms outside does not', async () => {
  const run = async (edgeMs) => { const w = world(); for (const ms of [5000, 6000, edgeMs]) w.log.push({ id: 'r' + ms, user_id: UID_A, status: 'ok', reason: null, created_at: new Date(w.clockMs - ms).toISOString() }); return call(w); };
  assert.equal((await run(59500)).status, 429, 'three rows inside the minute plus the new one is over');
  assert.equal((await run(60500)).status, 200, 'the row at 60.5 s is outside the minute');
});

/* ---- refusals that a good-looking body must not get around ---- */
test('a 304 is not a redirect: even with a Location pointing at a good image it is site_refused', async () => {
  const w = world(); w.site(ADDR, { status: 304, headers: { Location: 'https://other.example.org/b.png' }, body: new Uint8Array(0) });
  w.site('https://other.example.org/b.png', { status: 200, headers: {}, body: png() }); w.host('other.example.org', ['93.184.216.35']);
  const r = await call(w); assert.equal(r.status, 502); assert.equal((await body(r)).error, 'site_refused');
  assert.deepEqual(w.webCalls().map((c) => c.url), [ADDR]);
});
test('an error status from Auth is 401 even when its body looks like a user; an error status from the profile read is refused even when its body looks like a Pro row', async () => {
  let w = world(); let deps = w.deps(); const f = deps.fetch;
  deps = { ...deps, fetch: async (u, i) => (String(u).includes('/auth/v1/user') ? new Response(JSON.stringify({ id: UID_A, is_anonymous: false }), { status: 500 }) : f(u, i)) };
  let r = await call(w, deps); assert.equal(r.status, 401);
  w = world(); deps = w.deps(); const f2 = deps.fetch;
  deps = { ...deps, fetch: async (u, i) => (String(u).includes('/rest/v1/profiles') && (i?.method ?? 'GET') === 'GET' ? new Response(JSON.stringify([{ id: UID_A, tier: 'pro', biz_logo_url: ADDR }]), { status: 500 }) : f2(u, i)) };
  r = await call(w, deps); assert.equal(r.status, 403); assert.equal((await body(r)).error, 'pro_check_failed'); assert.equal(w.webCalls().length, 0);
});
test('the copy just written is never pruned, even when the folder lists it as old', async () => {
  const w = world(); const deps = w.deps(); const f = deps.fetch;
  deps.fetch = async (u, i) => { const r = await f(u, i); if (String(u).includes('/storage/v1/object/' + 'business-logos/') && i?.method === 'POST') for (const o of w.objects.values()) { o.created_at = w.clockMs - 7 * 86400000; o.updated_at = o.created_at; } return r; };
  const r = await call(w, deps); assert.equal(r.status, 200);
  assert.equal(w.objectsOf().length, 1, 'the new object is still there');
});
test('a text body with a WebP-looking chunk is not an image through the whole handler', async () => {
  const w = world(); w.site(ADDR, { status: 200, headers: { 'Content-Type': 'image/webp' }, body: pad([...enc('hello world!'), ...enc('VP8X'), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 60) });
  const r = await call(w); assert.equal(r.status, 422); assert.equal((await body(r)).error, 'not_image'); assert.deepEqual(w.objectsOf(), []);
});

/* ---- two header cases found by Sentinel's review of the mutation list ---- */
test('a lossless WebP that declares 1 x 16384 pixels is refused too_many_pixels', () => {
  const b = webpLossless(1, 16384, 40);
  assert.equal(b[20], 0x2f);
  const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] * 16777216);
  assert.equal(bits & 0x3fff, 0, 'width - 1 is 0'); assert.equal(Math.floor(bits / 16384), 16383, 'height - 1 is 16383');
  refuses(b, 'too_many_pixels');
});
test('a JPEG whose first frame header has a length field of 1 is refused not_image', () => {
  refuses(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x01, 0x08, 0x00, 0x20, 0x00, 0x30, 0x03]));
});
