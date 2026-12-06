// Tests for supabase/functions/estimate-pdf/handler.ts.   node --test tools/verify/estimate_pdf_handler.test.mjs   (Node 22.18+/24: runs the .ts directly)
// Sentinel's list T1 to T70, condensed; the ids are kept so the review can trace them. Every attack case also asserts that the
// Cloudflare mock was NOT reached and no log row was written (refuseClean).
// ESTIMATE_PDF_HANDLER=<path to a copy of handler.ts> runs the same tests against that copy (the mutation script does this).
// ESTIMATE_PDF_FIXTURES=<folder with real Cloudflare CF_*.pdf files> enables T56's real-PDF check (prints SKIPPED when unset).
// ESTIMATE_PDF_CORPUS=<folder with the real snapshot bodies> enables T68 (prints SKIPPED when unset).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createWorld, ENV, SECRETS, UID_A, UID_B, UID_X, CF_ACCOUNT, CF_TOKEN, ANON_KEY, makePdf, makePdfObjStm } from './estimate_pdf_fakes.mjs';

const HANDLER = process.env.ESTIMATE_PDF_HANDLER ? pathToFileURL(resolve(process.env.ESTIMATE_PDF_HANDLER)).href : new URL('../../supabase/functions/estimate-pdf/handler.ts', import.meta.url).href;
const H = await import(HANDLER);
const { handle, ALLOWED_ORIGINS } = H;

const URL_FN = 'https://proj.supabase.co/functions/v1/estimate-pdf';
let w; let logged;
beforeEach(() => {
  w = createWorld();
  logged = [];
  console.error = (...a) => logged.push(a.map(String).join(' '));
  console.log = (...a) => logged.push(a.map(String).join(' '));
});

const deps = (over = {}) => ({ env: ENV, fetch: w.fetch, now: w.now, sleep: w.sleep, setTimer: w.setTimer, clearTimer: w.clearTimer, ...over });
const send = (view, html, { token = 'tokA', origin = 'https://testing.chemcalc.co', method = 'POST', raw, extra, env } = {}) =>
  handle(new Request(URL_FN, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}) },
    body: method === 'POST' ? (raw ?? JSON.stringify({ view, html, ...(extra || {}) })) : undefined,
    ...(raw instanceof ReadableStream ? { duplex: 'half' } : {}),
  }), deps(env ? { env } : {}));
const body = async (r) => JSON.parse(await r.clone().text());

// ---- snapshot builders ----
const style = '<style>body{font-family:Arial,sans-serif}.x{color:#111}@media print{.y{color:#000}}@page{margin:0.5in}</style>';
const page = (view, inner = '', { head = '', bodyClass, label = true } = {}) =>
  `<!DOCTYPE html>\n<html lang="en"><head><meta charset="UTF-8"><title>Estimate</title>${style}${head}</head><body class="${bodyClass ?? `mp-canvas est-page print-${view}`}"><div class="est-container">${view === 'internal' && label ? '<div class="print-internal-label">INTERNAL COPY</div>' : ''}${inner}</div></body></html>`;
const SUMMARY = (inner = '') => page('summary', inner);
const ITEMIZED = (inner = '') => page('itemized', inner);
const INTERNAL = (inner = '') => page('internal', inner);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const sent = (n) => (w.cf.calls || []).length === n;
// a refusal: the status and code, nothing reached Cloudflare, no log row, and the reply says nothing about the html
async function refuseClean(res, status, code, fragments = []) {
  assert.equal(res.status, status, `status (got ${res.status} ${await res.clone().text()})`);
  const b = await body(res);
  if (code) assert.ok(Array.isArray(code) ? code.includes(b.error) : b.error === code, `code ${b.error}`);
  assert.equal(w.cfCalls(), 0, 'Cloudflare must not be reached');
  assert.equal(w.rows.length, 0, 'no log row may be written');
  const text = JSON.stringify(b);
  for (const f of fragments) assert.ok(!text.includes(f), `reply must not echo ${f}`);
  assert.ok(typeof b.message === 'string' && b.message.length > 0 && !/https?:|<|acct|token/i.test(b.message), 'message is short plain text');
  return b;
}
const fresh = () => { w.rows = []; w.cf.calls = []; w.calls.length = 0; };   // tests that send several bodies in a row start each one clean
const refuse = async (view, html, status, code, fragments) => { fresh(); return refuseClean(await send(view, html), status, code, fragments); };
const accept = async (view, html, label = '') => {
  fresh();
  const res = await send(view, html);
  assert.equal(res.status, 200, `${label} expected 200, got ${res.status} ${await res.clone().text()}`);
  return res;
};
const cfJson = () => w.cf.calls[w.cf.calls.length - 1].json;

/* ====================== ENVELOPE AND IDENTITY ====================== */
test('T1 no Authorization: 401, no row, nothing outbound', async () => {
  const r = await send('summary', SUMMARY(), { token: null });
  assert.equal(r.status, 401);
  assert.equal(w.calls.length, 0);
  assert.equal(w.rows.length, 0);
});
test('T1b a malformed Authorization header: 401', async () => {
  const r = await handle(new Request(URL_FN, { method: 'POST', headers: { Authorization: 'Basic abc' }, body: '{}' }), deps());
  assert.equal(r.status, 401);
  assert.equal(w.calls.length, 0);
});
test('T2 the anon key as bearer is rejected: 401, no profile read, no Cloudflare call', async () => {
  const r = await send('summary', SUMMARY(), { token: ANON_KEY });
  assert.equal(r.status, 401);
  assert.equal(w.calls.filter((c) => c.url.includes('/profiles')).length, 0);
  assert.equal(w.cfCalls(), 0);
});
test('T2b a token Auth does not know: 401; Auth down: 503 auth_unavailable', async () => {
  assert.equal((await send('summary', SUMMARY(), { token: 'nobody' })).status, 401);
  w.fail.authThrow = true;
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 503);
  assert.equal((await body(r)).error, 'auth_unavailable');
});
test('T3 a free user: 403 pro_required, no Cloudflare call, no row', async () => {
  const r = await send('summary', SUMMARY(), { token: 'tokF' });
  assert.equal(r.status, 403);
  assert.equal((await body(r)).error, 'pro_required');
  assert.equal(w.cfCalls(), 0);
  assert.equal(w.rows.length, 0);
});
test('T3b an active subscription counts as Pro', async () => {
  w.profiles.set(UID_B, { tier: 'free', subscription_status: 'active' });
  assert.equal((await send('summary', SUMMARY(), { token: 'tokB' })).status, 200);
});
test('T4 the plan lookup fails (error status, thrown, empty answer, odd shape): 403 pro_check_failed, no Cloudflare call', async () => {
  for (const f of [{ profileStatus: 500 }, { profileThrow: true }, { profileBody: [] }, { profileBody: [{ tier: 'pro' }, { tier: 'pro' }] }, { profileBody: { tier: 'pro' } }, { profileBody: [null] }]) {
    w = createWorld(); w.fail = f;
    const r = await send('summary', SUMMARY());
    assert.equal(r.status, 403, JSON.stringify(f));
    assert.equal((await body(r)).error, 'pro_check_failed');
    assert.equal(w.cfCalls(), 0);
    assert.equal(w.rows.length, 0);
  }
});
test('T5 CORS: an evil Origin gets no Allow-Origin; both allowed origins get it with Vary: Origin; OPTIONS is 204 with the allowed headers', async () => {
  assert.deepEqual(ALLOWED_ORIGINS, ['https://chemcalc.co', 'https://testing.chemcalc.co']);
  for (const origin of ALLOWED_ORIGINS) {
    const o = await send(null, null, { method: 'OPTIONS', origin });
    assert.equal(o.status, 204);
    assert.equal(o.headers.get('access-control-allow-origin'), origin);
    assert.equal(o.headers.get('vary'), 'Origin');
    for (const h of ['authorization', 'x-client-info', 'apikey', 'content-type']) assert.ok(o.headers.get('access-control-allow-headers').includes(h), h);
    const r = await send('summary', SUMMARY(), { origin });
    assert.equal(r.headers.get('access-control-allow-origin'), origin);
    assert.equal(r.headers.get('vary'), 'Origin');
  }
  for (const origin of ['https://evil.example', 'http://testing.chemcalc.co', 'https://chemcalc.co.evil.example', null]) {
    const o = await send(null, null, { method: 'OPTIONS', origin });
    assert.equal(o.status, 204);
    assert.equal(o.headers.get('access-control-allow-origin'), null, String(origin));
    const r = await send('summary', SUMMARY(), { origin });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  }
  assert.equal(w.calls.filter((c) => c.method === 'OPTIONS').length, 0);
});
test('T6 a declared Content-Length of 2,500,001 is refused (413) before the body is read', async () => {
  let pulled = 0;
  const stream = new ReadableStream({ pull(c) { pulled++; c.enqueue(new TextEncoder().encode('{}')); c.close(); } }, { highWaterMark: 0 });
  const req = new Request(URL_FN, { method: 'POST', headers: { Authorization: 'Bearer tokA', 'Content-Length': '2500001' }, body: stream, duplex: 'half' });
  if (req.headers.get('content-length') !== '2500001') return;   // this runtime drops the header: nothing to test here
  const before = pulled;   // a ReadableStream is pulled once when it is built; what matters is that the handler pulls no more
  const r = await handle(req, deps());
  assert.equal(r.status, 413);
  assert.equal(pulled, before, 'the body must not be read');
  assert.equal(w.rows.length, 0);
});
test('T7 a chunked 3 MB body with no Content-Length is 413 and the reader stops at the cap', async () => {
  let pulled = 0;
  const chunk = new Uint8Array(65536).fill(97);
  const stream = new ReadableStream({ pull(c) { pulled += chunk.length; c.enqueue(chunk); if (pulled >= 3000000) c.close(); } });
  const r = await send('summary', null, { raw: stream });
  assert.equal(r.status, 413);
  assert.equal((await body(r)).error, 'too_large');
  assert.ok(pulled <= H.MAX_BODY_BYTES + 3 * 65536, `pulled ${pulled}`);
  assert.equal(w.rows.length, 0);
});
test('T8 extra keys (title, user_id, pdfOptions, cf, setJavaScriptEnabled) are 400 bad_request, no Cloudflare call', async () => {
  for (const k of ['title', 'user_id', 'pdfOptions', 'cf', 'setJavaScriptEnabled', 'url', 'html2']) {
    await refuseClean(await send('summary', SUMMARY(), { extra: { [k]: 'x' } }), 400, 'bad_request');
  }
  await refuseClean(await send(null, null, { raw: JSON.stringify({ view: 'summary' }) }), 400, 'bad_request');
  await refuseClean(await send(null, null, { raw: JSON.stringify({ html: SUMMARY() }) }), 400, 'bad_request');
});
test('T9 view "cost", "Summary", "", null, an array, a number: 400', async () => {
  for (const v of ['cost', 'Summary', 'SUMMARY', '', null, ['summary'], 1, ' summary']) {
    await refuseClean(await send(null, null, { raw: JSON.stringify({ view: v, html: SUMMARY() }) }), 400, 'bad_request');
  }
});
test('T10 html "", null, 123, ["<p>"]: 400', async () => {
  for (const h of ['', null, 123, ['<p>'], {}]) {
    await refuseClean(await send(null, null, { raw: JSON.stringify({ view: 'summary', html: h }) }), 400, 'bad_request');
  }
});
test('T11 bad JSON, a JSON array, a bare string, an empty body: 400', async () => {
  for (const raw of ['{"view":', '[]', '"summary"', '', 'null', '123']) {
    await refuseClean(await send(null, null, { raw }), 400, 'bad_request');
  }
});
test('T12 a title key in any form is 400, and no caller string other than html reaches the Cloudflare request', async () => {
  for (const extra of [{ title: 'Boat' }, { Title: 'x' }, { 'title': 'x' }]) await refuseClean(await send('summary', SUMMARY(), { extra }), 400, 'bad_request');
  await accept('summary', SUMMARY('<p>ZZUNIQUE-HTML-TEXT</p>'));
  const c = w.cf.calls[0];
  const all = JSON.stringify({ url: c.url, headers: c.headers, keys: Object.keys(c.json) });
  assert.ok(!all.includes('ZZUNIQUE') && !all.includes('summary'));
});
test('T35 whitespace-only html: 400', async () => {
  for (const h of [' ', '\n\t  \r\n', ' ']) { if (h.trim() === '') await refuse('summary', h, 400, 'bad_request'); }
});
test('T69 GET and PUT: 405; a success carries Cache-Control: no-store and Content-Type: application/json', async () => {
  for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
    const r = await send('summary', null, { method });
    assert.equal(r.status, 405, method);
    assert.equal((await body(r)).error, 'method');
  }
  assert.equal(w.calls.length, 0);
  const ok = await accept('summary', SUMMARY());
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.headers.get('content-type'), 'application/json');
});

/* ====================== SANITIZER ATTACKS ====================== */
const bad = (name, view, html, code = 'unsafe_html', fragments = []) => test(name, async () => { await refuse(view, html, 400, code, fragments); });
const S = SUMMARY;
const withHead = (head) => page('summary', '', { head });

test('T13 <script> element, and the split-tag trick', async () => {
  await refuse('summary', S('<script>alert(1)</script>'), 400, 'unsafe_html');
  await refuse('summary', S('<scr<script></script>ipt>x</scr<script></script>ipt>'), 400);
  await refuse('summary', withHead('<script src="data:text/javascript,1"></script>'), 400);
  // a script that somehow slipped through would be in the Cloudflare body: it never reaches it
  assert.equal(w.cfCalls(), 0);
});
test('T14 the final Cloudflare body never contains "<script" for an accepted page', async () => {
  await accept('summary', S('<p>script &lt;script&gt; text</p><!-- inert <b>comment</b> -->'));
  assert.ok(!/<script/i.test(w.cf.calls[0].json.html));
});
test('T15 event attributes in every spelling', async () => {
  const cases = [`<img src="${PNG}" onerror=x>`, '<svg onload=x></svg>', '<a/onclick=x>x</a>', '<div ONCLICK="x">a</div>', '<div on\nclick="x">a</div>', '<div onmouseover = "x">a</div>', '<div onfocus=x>a</div>', '<p onclick="1">a</p>', '<span OnLoad="1">a</span>'];
  for (const c of cases) await refuse('summary', S(c), 400);
  await refuse('summary', page('summary', '', { bodyClass: 'print-summary" onload="x' }), 400);
  await refuse('summary', `<!DOCTYPE html><html><head></head><body onload=x class="print-summary"></body></html>`, 400);
});
test('T16 javascript: and data:text/html anchors, padded with tab, newline, entities, any case', async () => {
  const hrefs = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:x', 'jav&#x09;ascript:alert(1)', 'jav&#9;ascript:x', 'java&#10;script:x', '&#106;avascript:alert(1)', 'data:text/html,<b>x</b>', 'DATA:text/html;base64,AAAA', 'vbscript:x', '//evil.example/x', '/relative/path', 'relative', 'ftp://x/y', 'https://exa mple.com', 'https://x/y\u0001z'];
  for (const h of hrefs) await refuse('summary', S(`<a href="${h}">x</a>`), 400);
});
test('T17 <meta http-equiv=refresh> and <base href>', async () => {
  await refuse('summary', withHead('<meta http-equiv="refresh" content="0;url=https://evil.example">'), 400);
  await refuse('summary', withHead('<base href="https://evil.example/">'), 400);
  await refuse('summary', withHead('<meta name="viewport" content="width=device-width">'), 400);
});
test('T18 iframe, object, embed, form action, input type=image, video poster, audio, source srcset, picture, track, body/td background', async () => {
  const cases = ['<iframe src="https://x"></iframe>', '<object data="x"></object>', '<embed src="x">', '<form action="https://x"><input></form>', '<input type="image" src="https://x/i.png">', `<video poster="${PNG}"></video>`, '<audio src="x"></audio>', '<picture><source srcset="x"></picture>', '<track src="x">', '<table><tr><td background="x">a</td></tr></table>', '<frame src="x">', '<applet code="x"></applet>', '<noscript>x</noscript>', '<template><p>x</p></template>', '<canvas></canvas>', '<math><mi>x</mi></math>', '<button>x</button>', '<form></form>'];
  for (const c of cases) await refuse('summary', S(c), 400);
  await refuse('summary', page('summary', '', { bodyClass: 'print-summary' }).replace('<body ', '<body background="https://x/b.png" '), 400);
});
test('T19 <link rel=stylesheet|preload href=...>, including the data: css bypass: 400 external_resource each', async () => {
  for (const l of ['<link rel="stylesheet" href="https://cdn.example/a.css">', '<link rel="preload" href="https://x/f.woff2" as="font">', '<link rel="stylesheet" href="data:text/css;base64,Ym9keXt9">', '<link>', '<LINK rel=stylesheet href=//x/a.css>', '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css">']) {
    await refuse('summary', withHead(l), 400, 'external_resource');
  }
});
test('T20 @import in every form', async () => {
  const forms = ['@import url(https://x/a.css);', '@import "https://x/a.css";', '@import/**/url(//x/a.css);', '@IMPORT url(https://x/a.css);', '@import url("data:text/css,@import url(https://x)");', '@charset "utf-8";', '@namespace svg url(http://www.w3.org/2000/svg);', '@font-face{font-family:x}', '@-webkit-keyframes a{}', '@counter-style x{}'];
  for (const f of forms) await refuse('summary', withHead(`<style>${f}</style>`), 400);
  await accept('summary', withHead('<style>@media print{a{color:red}}@page{margin:0}@keyframes k{0%{opacity:0}}@supports (display:grid){a{color:red}}</style>'));
});
test('T21 CSS url forms, image-set, cursor, content, list-style, @font-face', async () => {
  const forms = ['a{background:url(https://x/p.png)}', "a{background:url( 'http://x' )}", 'a{background:url(//x/p.png)}', 'a{background:u\\72l(https://x)}', 'a{background:\\75rl(https://x)}', 'a{background:image-set("x.png" 1x)}', 'a{background:-webkit-image-set("x.png" 1x)}', 'a{cursor:url(https://x),auto}', 'a{content:url(https://x)}', 'a{list-style-image:url(https://x)}', '@font-face{src:url(https://x/f.woff2)}', 'a{background:url(images/x.jpg)}', 'a{background:url(data:image/svg+xml;base64,AAAA)}', 'a{background:url("data:text/html,x")}', 'a{background:cross-fade(url(#a),url(#b),50%)}', 'a{background:element(#x)}', 'a{background:paint(x)}', 'a{width:expression(alert(1))}', 'a{background:src(x)}', 'a{background:image(x)}', 'a{background:url(javascript:x)}', 'a{color:red} /* unterminated', 'a{background:URL(https://x)}', 'a{background:url(data:image/png;base64,AAAA) , url(https://x)}', 'a{background:url()}', 'a{background:url(#)}', 'a{background:url( "#a" ) }x\\'];
  for (const f of forms) await refuse('summary', withHead(`<style>${f}</style>`), 400);
  for (const f of [`a{background:url(${PNG})}`, `a{background:url( "${PNG}" )}`, "a{background:url('#grad')}", 'a{background:url(#grad)}', 'a{background-image:linear-gradient(red,blue)}', 'a{list-style-image:none}']) await accept('summary', withHead(`<style>${f}</style>`), f);
});
test('T22 an entity-encoded style attribute cannot hide a url()', async () => {
  for (const s of ['background:u&#114;l(https://x/p.png)', 'background:url(&#104;ttps://x/p.png)', 'background:&#117;rl(//x/p.png)', 'background:url(https://x/p.png)', 'background:image-set(x 1x)', 'behavior:url(x)']) {
    await refuse('summary', S(`<div style="${s}">a</div>`), 400);
  }
  await accept('summary', S(`<div style="background:url(&quot;${PNG}&quot;);color:#111">a</div>`));
});
test('T23 SVG and math: use href to a URL, xlink:href, image, script, foreignObject, math, animate refused; an internal #fragment use is accepted', async () => {
  const cases = ['<svg><use href="https://x/s.svg#a"/></svg>', '<svg><use xlink:href="#a"/></svg>', '<svg><image href="https://x/i.png"/></svg>', '<svg><script>alert(1)</script></svg>', '<svg><foreignObject><p>x</p></foreignObject></svg>', '<math href="x"><mi>x</mi></math>', '<svg><animate href="#a" attributeName="x"/></svg>', '<svg><set attributeName="x" to="1"/></svg>', '<svg><use href="data:image/svg+xml;base64,AAAA#a"/></svg>', '<svg><use href="//x/s.svg#a"/></svg>', '<path d="M0 0"/>', '<use href="#a"/>', '<svg xmlns="http://evil.example/svg"></svg>', '<svg><style>@import url(https://x)</style></svg>'];
  for (const c of cases) await refuse('summary', S(c), 400);
  await accept('summary', S('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><symbol id="icon-flask"><path d="M0 0L1 1" fill="none" stroke="#111" stroke-width="2"/></symbol><use href="#icon-flask"/><g transform="translate(1,1)"><circle cx="1" cy="1" r="1"/><rect x="0" y="0" width="1" height="1"/><line x1="0" y1="0" x2="1" y2="1"/><polyline points="0,0 1,1"/><polygon points="0,0 1,1 2,2"/></g></svg>'));
});
test('T24 data: types: svg and html refused (unsupported_image), png jpeg gif webp accepted, in img src and url()', async () => {
  for (const u of ['data:image/svg+xml;base64,AAAA', 'data:text/html,<b>x</b>', 'data:image/svg+xml,<svg/>', 'data:application/octet-stream;base64,AAAA']) {
    await refuse('summary', S(`<img src="${u.replace(/"/g, '&quot;')}" alt="x">`), 400, 'unsupported_image');
  }
  for (const t of ['png', 'jpeg', 'gif', 'webp']) {
    w = createWorld();
    await accept('summary', S(`<img src="data:image/${t};base64,AAAA" alt="x"><div style="background:url(data:image/${t};base64,AAAA)">a</div>`), t);
  }
  await refuse('summary', S('<div style="background:url(data:image/svg+xml;base64,AAAA)">a</div>'), 400);
});
test('T25 normal anchors are accepted and unchanged in the Cloudflare body: https, http, mailto, tel, #top', async () => {
  const html = S('<a href="https://example.com/a?b=1&amp;c=2">a</a><a href="http://example.com">b</a><a href="mailto:a@b.co">c</a><a href="tel:+13865550100">d</a><a href="#top">e</a>');
  await accept('summary', html);
  assert.equal(cfJson().html, html);
});
test('T26 NUL, an overlong UTF-8 sequence (0xC0 0xAF) and a lone surrogate (0xED 0xA0 0x80): 400 bad_request', async () => {
  const enc = (s) => new TextEncoder().encode(s);
  const j = (inner) => Buffer.concat([enc('{"view":"summary","html":"<p>'), inner, enc('</p>"}')]);
  const cases = [Buffer.from([0xC0, 0xAF]), Buffer.from([0xED, 0xA0, 0x80]), Buffer.from([0x00]), Buffer.from([0xFF, 0xFE])];
  for (const c of cases) await refuseClean(await send(null, null, { raw: new Uint8Array(j(c)) }), 400, 'bad_request');
  await refuseClean(await send('summary', 'a\u0000b'), 400, 'bad_request');          // escaped \u0000 inside the JSON string
  await refuseClean(await send('summary', SUMMARY('<p>x\u0000</p>')), 400, 'bad_request');
});
test('T27 time bombs: 2.4 MB of "<script", "<div>", "<a " and "&#" are refused in under 500 ms (no quadratic behaviour)', async () => {
  const bombs = { script: '<script'.repeat(Math.floor(2400000 / 7)), div: '<div>'.repeat(Math.floor(2400000 / 5)), a: '<a '.repeat(Math.floor(2400000 / 3)), entity: '&#'.repeat(1200000) };
  for (const [name, raw] of Object.entries(bombs)) {
    for (const html of [raw, SUMMARY(raw)]) {
      const t0 = performance.now();
      let err = null;
      try { H.checkSnapshot('summary', html); } catch (e) { err = e; }
      const ms = performance.now() - t0;
      assert.ok(err && (err.status === 400 || err.status === 413), `${name} must be refused`);
      assert.ok(ms < 500, `${name}: ${ms.toFixed(0)} ms`);
      const t1 = performance.now();
      const r = await send(null, null, { raw: JSON.stringify({ view: 'summary', html }) });
      assert.ok([400, 413].includes(r.status), `${name} through the handler: ${r.status}`);
      assert.ok(performance.now() - t1 < 500, `${name} through the handler`);
    }
  }
  assert.equal(w.cfCalls(), 0);
  assert.equal(w.rows.length, 0);
  // large VALID input is linear too: 2.4 MB of text with entities passes in time
  const big = SUMMARY('<p>' + '&amp;x'.repeat(380000) + '</p>');
  const t = performance.now();
  H.checkSnapshot('summary', big);
  assert.ok(performance.now() - t < 500, 'a big valid page is linear');
});
test('T28 size boundary: exactly 2,500,000 characters of valid html passes the sanitizer; 2,500,001 is 413 (envelope check)', async () => {
  const base = SUMMARY('<p></p>');
  const pad = (n) => SUMMARY('<p>' + 'x'.repeat(n - base.length) + '</p>');
  const ok = pad(2500000);
  assert.equal(ok.length, 2500000);
  H.checkSnapshot('summary', ok);
  const enc = (html) => new TextEncoder().encode(JSON.stringify({ view: 'summary', html }));
  assert.equal(H.parseEnvelope(enc(ok)).html.length, 2500000);
  assert.throws(() => H.parseEnvelope(enc(pad(2500001))), (e) => e.status === 413 && e.code === 'too_large');
  // through the handler, the body cap (2,500,000 bytes, envelope included) applies first
  const edge = (n) => JSON.stringify({ view: 'summary', html: pad(n) });
  const fit = 2500000 - (edge(base.length + 1000).length - (base.length + 1000));
  const r1 = await send(null, null, { raw: edge(fit) });
  assert.equal(r1.status, 200, 'a body of exactly 2,500,000 bytes passes the cap');
  const r2 = await send(null, null, { raw: edge(fit + 1) });
  assert.equal(r2.status, 413);
});
test('T29 comments: an inert comment is accepted; <!-->, <!--->, <![CDATA[, conditional comments, --!> and unterminated comments are refused', async () => {
  await accept('summary', S('<!-- <script>x</script> -->'));
  const cases = ['<!--><script>x</script>-->', '<!---><script>x</script>-->', '<![CDATA[<script>x</script>]]>', '<!--[if IE]><script>x</script><![endif]-->', '<!-- a --!><script>x</script>-->', '<!-- never ends', '<?xml version="1.0"?>', '<!ELEMENT x>', '<!DOCTYPE html>', '<!doctype svg>'];
  for (const c of cases) { w = createWorld(); await refuse('summary', S(c), 400); }
});
test('T30 case and separators: <ScRiPt >, <script\\n>, <svg/onload=x>, <a/href=javascript:x>, </script > and friends', async () => {
  const cases = ['<ScRiPt >x</ScRiPt >', '<script\n>x</script\n>', '<svg/onload=x></svg>', '<a/href=javascript:x>x</a>', '<div></script >', '<img/src="data:image/png;base64,AAAA">', '<a href="https://x"class="y">a</a>', '<a href="https://x" href="https://y">a</a>', '<a HREF="https://x" href="https://y">a</a>', '<div class="a>', '<div', '<div/>', '<p/>a', '<input value=a"b>', '<img src=x y>'];
  for (const c of cases) await refuse('summary', S(c), 400);
});

/* ====================== REALISTIC FAILURES ====================== */
test('T31 an external logo: 400 external_resource, and the message does not echo the address', async () => {
  const b = await refuse('summary', S('<img src="https://example.com/secret-logo.png" alt="">'), 400, 'external_resource', ['example.com', 'secret-logo']);
  assert.ok(/embedded/i.test(b.message));
  await refuse('summary', S('<img src="//example.com/logo.png">'), 400, 'external_resource');
  await refuse('summary', S('<img src="http://example.com/logo.png">'), 400, 'external_resource');
});
test('T32 the Bootstrap jsDelivr link and the Google Fonts link left in: 400 external_resource', async () => {
  await refuse('summary', withHead('<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" integrity="sha384-x" crossorigin="anonymous">'), 400, 'external_resource');
  await refuse('summary', withHead('<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">'), 400, 'external_resource');
});
test('T33 logo types: png, jpeg, webp, gif accepted (also DATA:IMAGE/PNG;BASE64,); x-icon, avif, svg, charset parameter, a missing ;base64, an over-long URI: 400 unsupported_image', async () => {
  for (const u of [`data:image/png;base64,AAAA`, 'data:image/jpeg;base64,AAAA', 'data:image/webp;base64,AAAA', 'data:image/gif;base64,AAAA', 'DATA:IMAGE/PNG;BASE64,AAAA']) { w = createWorld(); await accept('summary', S(`<img src="${u}" alt="">`), u); }
  for (const u of ['data:image/x-icon;base64,AAAA', 'data:image/avif;base64,AAAA', 'data:image/svg+xml;base64,AAAA', 'data:image/png;charset=utf-8;base64,AAAA', 'data:image/png,AAAA', 'data:image/png;base64,', 'data:image/png;base64,AA AA', 'data:image/png;base64,AA*A', 'data:image/png;base64,' + 'A'.repeat(400000), 'image/png;base64,AAAA', '']) {
    w = createWorld();
    await refuse('summary', S(`<img src="${u}" alt="">`), 400, 'unsupported_image');
  }
});
test('T34 3 MB of valid html: 413', async () => {
  const html = SUMMARY('<p>' + 'x'.repeat(3000000) + '</p>');
  await refuseClean(await send('summary', html), 413, 'too_large');
});
test('T36 the minimal happy path for each view with the right body class: 200, the mock called once, pdfBase64 + pages + bytes, the log row written', async () => {
  for (const [view, html] of [['summary', SUMMARY('<p>Hi</p>')], ['itemized', ITEMIZED('<p>Hi</p>')], ['internal', INTERNAL('<p>Hi</p>')]]) {
    w = createWorld();
    const r = await accept(view, html, view);
    const b = await body(r);
    assert.equal(w.cfCalls(), 1);
    assert.deepEqual(Object.keys(b).sort(), ['bytes', 'pages', 'pdfBase64']);
    assert.equal(b.pages, 3);
    assert.equal(Buffer.from(b.pdfBase64, 'base64').length, b.bytes);
    assert.equal(w.rows.length, 1);
    assert.equal(w.rows[0].view, view);
    assert.equal(w.rows[0].user_id, UID_A);
    assert.equal(w.rows[0].status, 'ok');
  }
});
test('T70 a Pro logo as data:image/png;base64 of 300,000 characters passes; the same logo as an https URL is T31', async () => {
  const uri = 'data:image/png;base64,' + 'A'.repeat(300000 - 22);
  assert.equal(uri.length, 300000);
  await accept('summary', S(`<img src="${uri}" alt="logo">`));
  w = createWorld();
  await refuse('summary', S('<img src="https://example.com/logo.png" alt="logo">'), 400, 'external_resource');
});

/* ====================== LEAK CHECK ====================== */
test('T37 Summary with <td class="col-cost">: 422 leak_check', async () => {
  await refuse('summary', SUMMARY('<table><tbody><tr><td class="col-cost">12.00</td></tr></tbody></table>'), 422, 'leak_check');
});
const LEAKS = [['class', 'col-cost'], ['class', 'col-markup'], ['class', 'col-retail'], ['class', 'markup-control'], ['class', 'markup-input'], ['class', 'cost-input'], ['class', 'markup-row-input'], ['class', 'internal-summary'], ['class', 'internal-label'],
  ['id', 'internalSummary'], ['id', 'sumCostMaterials'], ['id', 'grossProfit'], ['id', 'marginPct'], ['id', 'materialsMarkup']];
test('T38 Itemized (and Summary) with each marker alone: 422 leak_check each', async () => {
  for (const [kind, name] of LEAKS) {
    for (const [view, mk] of [['itemized', ITEMIZED], ['summary', SUMMARY]]) {
      w = createWorld();
      await refuse(view, mk(`<div ${kind}="x ${name} y">a</div>`.replace(`${kind}="x ${name} y"`, kind === 'class' ? `class="x ${name} y"` : `id="${name}"`)), 422, 'leak_check');
    }
  }
  w = createWorld();
  await refuse('itemized', ITEMIZED('<div class="COL-COST">a</div>'), 422, 'leak_check');       // class matching is case-insensitive here (stricter)
  await refuse('itemized', ITEMIZED('<div id="GrossProfit">a</div>'), 422, 'leak_check');
});
test('T39 the prefix trap: id="internalSummaryFull" (the legitimate totals block) and a print-internal-label-free page are ACCEPTED in Itemized', async () => {
  await accept('itemized', ITEMIZED('<div id="internalSummaryFull" class="summary-grid"><div class="summary-row"><span>Materials</span><span id="sumMaterials">$10.00</span></div></div>'));
  w = createWorld();
  await accept('summary', SUMMARY('<div class="internal-summary-full col-cost-note markup-controls cost-inputs">x</div>'), 'class prefixes and suffixes are different tokens');
});
test('T40 ChemCalc-generated cost phrases in Summary text: 422', async () => {
  for (const t of ['Your Cost (Materials)', 'Gross Profit', 'Internal - Not visible to customer', 'Markup %', 'your cost ($)', '<b>Your</b> Cost (Materials)', 'GROSS&nbsp;PROFIT', 'Gross\n  Profit']) {
    w = createWorld();
    await refuse('summary', SUMMARY(`<div><span>${t}</span></div>`), 422, 'leak_check');
    w = createWorld();
    await refuse('itemized', ITEMIZED(`<div><span>${t}</span></div>`), 422, 'leak_check');
  }
});
test('T41 view summary with body class print-internal, and view itemized with print-summary: 422 view_mismatch', async () => {
  await refuse('summary', page('summary', '', { bodyClass: 'print-internal' }), 422, 'view_mismatch');
  await refuse('itemized', page('itemized', '', { bodyClass: 'print-summary' }), 422, 'view_mismatch');
  await refuse('summary', page('summary', '', { bodyClass: 'print-summary print-itemized' }), 422, 'view_mismatch');
  await refuse('summary', page('summary', '', { bodyClass: 'mp-canvas' }), 422, 'view_mismatch');
  await refuse('summary', '<!DOCTYPE html><html><head><title>x</title></head></html>', 422, 'view_mismatch');
});
test('T42 view internal with body class print-summary, without the visible INTERNAL COPY line, and print-internal-label in a customer view: 422 view_mismatch', async () => {
  await refuse('internal', page('internal', '', { bodyClass: 'print-summary' }), 422, 'view_mismatch');
  await refuse('internal', page('internal', '<p>x</p>', { label: false }), 422, 'view_mismatch');
  await refuse('internal', page('internal', '<div class="print-internal-label">Internal copy</div>', { label: false }), 422, 'view_mismatch');     // wrong text
  await refuse('internal', page('internal', '<div>INTERNAL COPY</div>', { label: false }), 422, 'view_mismatch');                                   // right text, not in the label element
  await refuse('summary', SUMMARY('<div class="print-internal-label">INTERNAL COPY</div>'), 422, 'view_mismatch');
  await refuse('itemized', ITEMIZED('<div class="print-internal-label">INTERNAL COPY</div>'), 422, 'view_mismatch');
  w = createWorld();
  await accept('internal', page('internal', '<div class="print-internal-label"><b>INTERNAL COPY</b></div>', { label: false }));
});
test('T43 marine words in user text are ACCEPTED in Summary, Itemized and Internal', async () => {
  const text = '<p>Replace the internal stringer</p><p>Wholesale Marine Supply</p><p>non-profit</p><p>cost-plus</p><p>gelcoat margin of error</p><p>markup of paint, profit and cost of materials; the margin is thin</p><p>Internal Revenue</p>';
  for (const [view, mk] of [['summary', SUMMARY], ['itemized', ITEMIZED], ['internal', INTERNAL]]) { w = createWorld(); await accept(view, mk(text), view); }
});
test('T44 a help modal, a d-print-none node, a d-none node or a hidden attribute still present: 422 non_print_content', async () => {
  for (const frag of ['<div class="help-popover">wholesale costs and true gross profit margin</div>', '<div class="d-print-none">x</div>', '<div class="modal fade">x</div>', '<div class="modal-dialog">x</div>', '<div class="modal-backdrop">x</div>', '<div class="d-none">x</div>', '<div hidden>x</div>', '<div class="a d-print-none b">x</div>', '<div hidden="">x</div>']) {
    for (const [view, mk] of [['summary', SUMMARY], ['itemized', ITEMIZED], ['internal', INTERNAL]]) { w = createWorld(); await refuse(view, mk(frag), 422, 'non_print_content'); }
  }
});
test('T45 view internal with every cost column: accepted, and the Cloudflare body equals the input', async () => {
  const html = INTERNAL('<table id="materialsTable"><thead><tr><th class="col-cost">Your<br>Cost ($)</th><th class="col-markup">Markup<br>%</th><th class="col-retail">Retail</th></tr></thead><tbody><tr><td class="col-cost"><input type="number" class="cost-input" value="12.00"></td><td class="col-markup"><input type="number" class="markup-row-input" value="40"></td><td class="col-retail">$16.80</td></tr></tbody></table><div class="markup-control"><label class="est-label">Markup %</label><input id="materialsMarkup" class="markup-input" type="number" value="40"></div><div id="internalSummary" class="internal-summary"><div class="internal-label">Internal - Not visible to customer</div><div><span>Your Cost (Materials)</span><span id="sumCostMaterials">$12.00</span></div><div><span>Gross Profit</span><span id="grossProfit">$4.80</span></div><div id="marginPct">28%</div></div>');
  await accept('internal', html);
  assert.equal(cfJson().html, html);
});
test('T46 the standard Terms sentence ("billed at cost") and a custom Terms text with "cost" and "margin" are ACCEPTED in Summary and Itemized', async () => {
  const terms = '<div id="legalText" class="legal-text">A 50% deposit is required prior to commencement of work (material costs are separate and billed at cost). Custom: any cost overrun or margin change needs written approval.</div>';
  for (const [view, mk] of [['summary', SUMMARY], ['itemized', ITEMIZED]]) { w = createWorld(); await accept(view, mk(terms), view); }
});

/* ====================== LIMITS AND TABLE ====================== */
const ok = async (n = 1, gap = 1000) => { for (let i = 0; i < n; i++) { const r = await send('summary', SUMMARY()); assert.equal(r.status, 200, `request ${i + 1}: ${await r.clone().text()}`); w.advance(gap); } };
test('T47 3 renders inside 60 s pass, the 4th is 429 limit with no Cloudflare call, and its row is marked limited', async () => {
  await ok(3);
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 429);
  assert.equal((await body(r)).error, 'limit');
  assert.equal(w.cfCalls(), 3);
  assert.equal(w.rows.length, 4);
  assert.equal(w.rows[3].status, 'limited');
  w.advance(61000);
  assert.equal((await send('summary', SUMMARY())).status, 200, 'a minute later it passes again');
});
test('T48 10 renders in 24 h pass, the 11th is 429 limit_day with the daily sentence, no Cloudflare call, and its row is marked limited', async () => {
  await ok(10, 61000);
  assert.equal(w.cfCalls(), 10);
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 429);
  const b = await body(r);
  assert.equal(b.error, 'limit_day');
  assert.equal(b.message, 'You have reached the limit of 10 PDFs for Trello today.');
  assert.equal(w.cfCalls(), 10);
  assert.equal(w.rows[w.rows.length - 1].status, 'limited');
  w.advance(DAY - 10 * 61000 + 1000);
  assert.equal((await send('summary', SUMMARY())).status, 200, 'a day later it passes again');
});
const DAY = 86400000;
test('T49 user B\'s first request succeeds while user A is limited', async () => {
  await ok(3);
  assert.equal((await send('summary', SUMMARY())).status, 429);
  assert.equal((await send('summary', SUMMARY(), { token: 'tokB' })).status, 200);
});
test('T50 RACE: 6 simultaneous requests from one user on an empty table: at most 3 reach Cloudflare, the rest are 429', async () => {
  const rs = await Promise.all(Array.from({ length: 6 }, () => send('summary', SUMMARY())));
  const codes = rs.map((r) => r.status);
  assert.ok(w.cfCalls() <= 3, `${w.cfCalls()} reached Cloudflare`);
  assert.ok(codes.filter((c) => c === 200).length <= 3);
  assert.ok(codes.every((c) => c === 200 || c === 429), codes.join());
  assert.equal(codes.filter((c) => c === 429).length, 6 - codes.filter((c) => c === 200).length);
});
test('T51 the global cap: other users\' rows whose ms sum to 480,000 or more, and the 1001-row case: 503 busy_today, no Cloudflare call', async () => {
  w.addRow({ ms: 240000 }); w.addRow({ ms: 240000 });
  let r = await send('summary', SUMMARY());
  assert.equal(r.status, 503);
  assert.equal((await body(r)).error, 'busy_today');
  assert.equal(w.cfCalls(), 0);
  assert.equal(w.rows[w.rows.length - 1].status, 'busy');
  // just under the budget passes (the new row counts 3000 itself)
  w = createWorld();
  w.addRow({ ms: 240000 }); w.addRow({ ms: 236999 });
  assert.equal((await send('summary', SUMMARY())).status, 200);
  w = createWorld();
  w.addRow({ ms: 240000 }); w.addRow({ ms: 237000 });
  assert.equal((await send('summary', SUMMARY())).status, 503, '480,000 exactly is busy');
  // 1001 rows
  w = createWorld();
  for (let i = 0; i < 1001; i++) w.addRow({ ms: 1, user_id: i % 2 ? UID_X : UID_B });
  r = await send('summary', SUMMARY());
  assert.equal(r.status, 503);
  assert.equal(w.cfCalls(), 0);
  w = createWorld();
  for (let i = 0; i < 999; i++) w.addRow({ ms: 1 });
  assert.equal((await send('summary', SUMMARY())).status, 200, '999 + the new row is 1000 rows: still fine');
});
test('T51b a row with no ms counts 3000; a fresh started row counts 3000; an old started row, a limited row and a busy row count nothing; yesterday does not count', async () => {
  for (let i = 0; i < 160; i++) w.addRow({ ms: null });                  // 160 x 3000 = 480,000
  assert.equal((await send('summary', SUMMARY())).status, 503);
  w = createWorld();
  for (let i = 0; i < 160; i++) w.addRow({ status: 'started', ms: null });
  assert.equal((await send('summary', SUMMARY())).status, 503, 'fresh started rows count');
  w = createWorld();
  for (let i = 0; i < 400; i++) w.addRow({ status: i % 2 ? 'limited' : 'busy', ms: 600000 });
  assert.equal((await send('summary', SUMMARY())).status, 200, 'limited and busy rows are never counted');
  w = createWorld();
  for (let i = 0; i < 160; i++) w.addRow({ status: 'started', ms: null, created_at: new Date(w.now() - 151000).toISOString() });
  assert.equal((await send('summary', SUMMARY())).status, 200, 'a started row older than 150 s counts nothing');
  w = createWorld();
  const dayStart = Date.UTC(2026, 11, 5);
  for (let i = 0; i < 5; i++) w.addRow({ ms: 600000, created_at: new Date(dayStart - 3600000).toISOString() });
  assert.equal((await send('summary', SUMMARY())).status, 200, 'rows of the previous UTC day do not count');
});
test('T52 the insert fails: 503 db_unavailable, no Cloudflare call; a failing read does the same', async () => {
  for (const f of [{ insertStatus: 500 }, { insertThrow: true }, { readStatus: 500 }, { readThrow: true }]) {
    w = createWorld(); w.fail = f;
    const r = await send('summary', SUMMARY());
    assert.equal(r.status, 503, JSON.stringify(f));
    assert.equal((await body(r)).error, 'db_unavailable');
    assert.equal(w.cfCalls(), 0);
  }
});

/* ====================== RENDER (Cloudflare mock) ====================== */
const cfNext = (...behaviours) => { w.cf.queue.push(...behaviours); };
test('T53 success: a 690 KB %PDF- body: 200, bytes equals the decoded length, pages matches, ms stored from X-Browser-Ms-Used', async () => {
  cfNext({ status: 200, body: makePdf(4, 690000), headers: { 'X-Browser-Ms-Used': '2345' } });
  const r = await accept('summary', SUMMARY());
  const b = await body(r);
  assert.equal(b.bytes, 690000);
  assert.equal(Buffer.from(b.pdfBase64, 'base64').length, 690000);
  assert.equal(b.pages, 4);
  assert.equal(w.rows[0].ms, 2345);
  assert.equal(w.rows[0].status, 'ok');
  assert.ok(logged.some((l) => /ms=2345 ms_source=header/.test(l)));
});
test('T53b without the header the measured wall time is stored and the log says so', async () => {
  cfNext({ status: 200, body: makePdf(2, 5000), headers: {}, advance: 2750 });
  await accept('summary', SUMMARY());
  assert.equal(w.rows[0].ms, 2750);
  assert.ok(logged.some((l) => /ms_source=wall/.test(l)));
  w = createWorld();
  cfNext({ status: 200, body: makePdf(2, 5000), headers: { 'X-Browser-Ms-Used': 'soon' }, advance: 1500 });
  await accept('summary', SUMMARY());
  assert.equal(w.rows[0].ms, 1500);
});
test('T54 a 200 whose body is HTML or JSON or empty: 502 render_failed, the row is marked failed', async () => {
  for (const b of ['<html><body>Error</body></html>', '{"success":true,"result":"x"}', '', '%PD', ' %PDF-1.4']) {
    w = createWorld();
    cfNext({ status: 200, body: b, headers: { 'X-Browser-Ms-Used': '900' } });
    const r = await send('summary', SUMMARY());
    assert.equal(r.status, 502, JSON.stringify(b));
    assert.equal((await body(r)).error, 'render_failed');
    assert.equal(w.rows[0].status, 'failed');
    assert.equal(w.cfCalls(), 1);
  }
});
test('T55 1,200,000 bytes passes; 1,200,001 is 502', async () => {
  cfNext({ status: 200, body: makePdf(3, 1200000), headers: {} });
  assert.equal((await send('summary', SUMMARY())).status, 200);
  w = createWorld();
  cfNext({ status: 200, body: makePdf(3, 1200001), headers: {} });
  assert.equal((await send('summary', SUMMARY())).status, 502);
});
test('T56 page counter: a 20-page PDF passes, a 21-page PDF is 502; object streams, disagreeing methods and no pages are 502', async () => {
  cfNext({ status: 200, body: makePdf(20), headers: {} });
  assert.equal((await body(await accept('summary', SUMMARY()))).pages, 20);
  for (const bad of [makePdf(21), makePdfObjStm(2), new Uint8Array(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n')), new Uint8Array(Buffer.from('%PDF-1.4\n2 0 obj\n<< /Type /Pages /Count 3 /Kids [] >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n'))]) {
    w = createWorld();
    cfNext({ status: 200, body: bad, headers: {} });
    assert.equal((await send('summary', SUMMARY())).status, 502);
  }
  assert.equal(H.countPdfPages(makePdf(1)), 1);
  assert.equal(H.countPdfPages(makePdf(7)), 7);
  assert.equal(H.countPdfPages(makePdfObjStm(3)), null);
});
test('T56b the counter agrees with the real Cloudflare PDFs (ESTIMATE_PDF_FIXTURES)', async (t) => {
  const dir = process.env.ESTIMATE_PDF_FIXTURES;
  if (!dir || !existsSync(dir)) { t.skip('SKIPPED: ESTIMATE_PDF_FIXTURES is not set'); console.error('SKIPPED T56b: ESTIMATE_PDF_FIXTURES is not set'); return; }
  // expected counts belong to the Stage 1b fixture folder (spike2/stage1b): the QA Summary is 2 pages since Stage 1b
  const expected = { 'CF_1_Summary_QA.pdf': 2, 'CF_2_Itemized_QA.pdf': 4, 'CF_3_Internal_Copy_QA.pdf': 4, 'CF_4_Itemized_LONGNAMES.pdf': 4, 'CF_5_Internal_Copy_LONGNAMES.pdf': 4 };
  const files = readdirSync(dir).filter((f) => /^CF_.*\.pdf$/.test(f));
  assert.ok(files.length >= 3, 'at least 3 real Cloudflare PDFs');
  for (const f of files) {
    const n = H.countPdfPages(new Uint8Array(readFileSync(resolve(dir, f))));
    assert.ok(n !== null && n >= 1, `${f}: counted ${n}`);
    if (expected[f] !== undefined) assert.equal(n, expected[f], f);
  }
});
test('T57 per-second 429 with Retry-After: 2 then 200 waits 2 s; Retry-After: 9999 waits 12 s; no header waits 10 s; clamps and junk', async () => {
  const run = async (headers) => { w = createWorld(); cfNext({ status: 429, body: 'Too many requests', headers }); const r = await send('summary', SUMMARY()); assert.equal(r.status, 200, JSON.stringify(headers)); assert.equal(w.cfCalls(), 2); return w.sleeps.slice(); };
  assert.deepEqual(await run({ 'Retry-After': '2' }), [2000]);
  assert.deepEqual(await run({ 'Retry-After': '9999' }), [12000]);
  assert.deepEqual(await run({}), [10000]);
  assert.deepEqual(await run({ 'Retry-After': '0' }), [1000]);
  assert.deepEqual(await run({ 'Retry-After': 'tomorrow' }), [10000]);
  assert.deepEqual(await run({ 'Retry-After': '12' }), [12000]);
  assert.deepEqual(await run({ 'Retry-After': '11' }), [11000]);
});
test('T58 three retries all 429: 503 busy, 4 calls, total waits at most 36 s', async () => {
  for (let i = 0; i < 6; i++) cfNext({ status: 429, body: 'slow down', headers: { 'Retry-After': '9999' } });
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 503);
  assert.equal((await body(r)).error, 'busy');
  assert.equal(w.cfCalls(), 4);
  assert.ok(w.sleeps.reduce((a, b) => a + b, 0) <= 36000);
  assert.equal(w.rows[0].status, 'busy');
});
test('T59 the daily 429 ("Browser time limit exceeded"): 503 busy_today after exactly 1 Cloudflare call, no wait', async () => {
  cfNext({ status: 429, body: 'Browser time limit exceeded for today', headers: { 'Retry-After': '1' } });
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 503);
  assert.equal((await body(r)).error, 'busy_today');
  assert.equal(w.cfCalls(), 1);
  assert.deepEqual(w.sleeps, []);
  w = createWorld();
  cfNext({ status: 429, body: '{"errors":[{"message":"BROWSER TIME LIMIT EXCEEDED"}]}', headers: {} });
  assert.equal((await body(await send('summary', SUMMARY()))).error, 'busy_today');
});
test('T60 Cloudflare 401 or 403: 502 render_failed, the reply never mentions a token or account, the log says only cf_auth', async () => {
  for (const status of [401, 403]) {
    w = createWorld(); logged = [];
    cfNext({ status, body: `{"errors":[{"code":10000,"message":"Authentication error for ${CF_ACCOUNT} ${CF_TOKEN}"}]}` });
    const r = await send('summary', SUMMARY());
    assert.equal(r.status, 502);
    const text = await r.clone().text();
    assert.equal((await body(r)).error, 'render_failed');
    for (const s of [CF_ACCOUNT, CF_TOKEN, 'token', 'Authentication', 'account']) assert.ok(!text.includes(s), s);
    assert.ok(logged.some((l) => /reason=cf_auth/.test(l)));
    assert.ok(!logged.join('\n').includes(CF_TOKEN) && !logged.join('\n').includes(CF_ACCOUNT));
    assert.equal(w.cfCalls(), 1);
  }
});
test('T61 Cloudflare 5xx, a network error and a call that never returns: 502 render_failed, no retry, the 100 s deadline is honoured', async () => {
  for (const b of [{ status: 500, body: 'oops' }, { status: 502, body: 'bad gateway' }, { status: 503, body: 'x' }, { status: 400, body: 'x' }, { status: 404, body: 'x' }, { throw: new TypeError(`error sending request for url (https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/browser-run/pdf)`) }]) {
    w = createWorld(); logged = [];
    cfNext(b);
    const r = await send('summary', SUMMARY());
    assert.equal(r.status, 502);
    assert.equal(w.cfCalls(), 1, 'no retry');
    assert.ok(!(await r.clone().text()).includes(CF_ACCOUNT));
    assert.ok(!logged.join('\n').includes(CF_ACCOUNT), 'a failed fetch must not leak the url into the log');
  }
  w = createWorld(); w.timerMode = 'fire'; cfNext({ hang: true });
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 502, 'a call that never returns is aborted at the per-call timeout');
  assert.equal(w.cfCalls(), 1);
  // the overall deadline: each 429 takes 30 s; after the third the remaining time is under 15 s, so no fourth call
  w = createWorld();
  for (let i = 0; i < 6; i++) cfNext({ status: 429, body: 'slow', headers: { 'Retry-After': '1' }, advance: 30000 });
  const d = await send('summary', SUMMARY());
  assert.equal(d.status, 503);
  assert.equal((await body(d)).error, 'busy');
  assert.equal(w.cfCalls(), 3, 'no attempt starts with less than 15 s of the 100 s left');
});
test('T62 CF_ACCOUNT_ID or CF_API_TOKEN missing: 500 config, and no outbound request at all', async () => {
  for (const env of [{ ...ENV, CF_ACCOUNT_ID: '' }, { ...ENV, CF_API_TOKEN: '' }, { ...ENV, CF_ACCOUNT_ID: undefined }]) {
    w = createWorld();
    const r = await send('summary', SUMMARY(), { env });
    assert.equal(r.status, 500);
    assert.equal((await body(r)).error, 'config');
    assert.equal(w.calls.length, 0);
  }
  w = createWorld();
  assert.equal((await send('summary', SUMMARY(), { env: { ...ENV, SUPABASE_SERVICE_ROLE_KEY: '' } })).status, 500);
});
test('T63 the Cloudflare error body holds a client name, email and phone: none of it appears in the reply or in any console line', async () => {
  const pii = 'John Q Client john.client@example.test (386) 555-0100 Found Joy SY061';
  for (const status of [500, 429, 403, 400]) {
    w = createWorld(); logged = [];
    cfNext({ status, body: pii }, { status, body: pii }, { status, body: pii }, { status, body: pii }, { status, body: pii });
    const r = await send('summary', SUMMARY(`<p>${pii}</p>`));
    const text = await r.clone().text();
    for (const f of ['John', 'example.test', '555-0100', 'Found Joy', 'SY061']) {
      assert.ok(!text.includes(f), `reply leaked ${f}`);
      assert.ok(!logged.join('\n').includes(f), `log leaked ${f}`);
    }
  }
});
test('T64 the Cloudflare request body has exactly the allowed keys, html equals the sanitized input, the URL holds only the account id, the header is Authorization: Bearer <env token>', async () => {
  const html = SUMMARY('<p>Hello</p>');
  await accept('summary', html);
  const c = w.cf.calls[0];
  assert.equal(c.url, `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/browser-run/pdf`);
  assert.equal(c.headers.authorization, `Bearer ${CF_TOKEN}`);
  assert.equal(c.headers['content-type'], 'application/json');
  assert.deepEqual(Object.keys(c.json).sort(), ['gotoOptions', 'html', 'pdfOptions', 'rejectResourceTypes', 'setJavaScriptEnabled']);
  assert.equal(c.json.html, html);
  assert.deepEqual(c.json.pdfOptions, { format: 'letter', printBackground: false, preferCSSPageSize: true });
  assert.deepEqual(c.json.gotoOptions, { timeout: 30000 });
  assert.equal(c.json.setJavaScriptEnabled, false);
  assert.deepEqual(c.json.rejectResourceTypes, ['script', 'xhr', 'fetch', 'websocket', 'eventsource', 'media', 'texttrack', 'ping', 'prefetch']);
  assert.deepEqual(Object.keys(c.headers).sort(), ['authorization', 'content-type']);
  assert.ok(c.signal, 'a per-call abort signal');
});
test('T65 no caller value (view, html fragment, extra field) appears in the Cloudflare URL, headers or option keys', async () => {
  await accept('itemized', ITEMIZED('<p>ZZFRAGMENT-9f3a</p>'));
  const c = w.cf.calls[0];
  const outside = JSON.stringify({ url: c.url, headers: c.headers, options: { ...c.json, html: undefined } });
  for (const f of ['ZZFRAGMENT', 'itemized', 'tokA', 'Itemized']) assert.ok(!outside.includes(f), f);
  assert.equal(w.cfCalls(), 1);
});
test('T66 log capture: on success and on every failure the console lines hold only view, sizes, ms, status and codes', async () => {
  const secretsLike = [...SECRETS, UID_A, UID_B, 'x@example.test', 'ZZHTMLFRAGMENT', 'https://', 'http://', 'bearer', 'Bearer'];
  const scenarios = [
    async () => { await send('summary', SUMMARY('<p>ZZHTMLFRAGMENT</p>')); },
    async () => { await send('summary', SUMMARY('<p>ZZHTMLFRAGMENT</p><script>x</script>')); },
    async () => { cfNext({ status: 500, body: 'ZZHTMLFRAGMENT' }); await send('summary', SUMMARY('<p>ZZHTMLFRAGMENT</p>')); },
    async () => { cfNext({ throw: Object.assign(new Error(`failed ${CF_ACCOUNT} ${CF_TOKEN}`), { name: `Err-${CF_TOKEN}` }) }); await send('summary', SUMMARY()); },
    async () => { cfNext({ status: 429, body: 'Browser time limit exceeded' }); await send('summary', SUMMARY()); },
    async () => { await send('summary', SUMMARY(), { token: 'tokF' }); },
    async () => { await send('summary', SUMMARY('<p>ZZHTMLFRAGMENT</p><p class="col-cost">1</p>')); },
    async () => { w.fail.insertThrow = true; await send('summary', SUMMARY()); },
    async () => { w.fail.authThrow = true; await send('summary', SUMMARY()); },
    async () => { w.fail.profileThrow = true; await send('summary', SUMMARY()); },
  ];
  for (const run of scenarios) {
    w = createWorld(); logged = [];
    await run();
    const text = logged.join('\n');
    for (const s of secretsLike) assert.ok(!text.includes(s), `a log line leaked ${s}: ${text}`);
    for (const line of logged.filter((l) => l.startsWith('estimate-pdf: outcome='))) {
      assert.match(line, /^estimate-pdf: outcome=(ok|refused) view=(summary|itemized|internal|-) in_bytes=\d+ pdf_bytes=\d+ ms=(\d+|-) ms_source=(header|wall|-) cf_status=(\d+|-) code=[a-z_]+( reason=[a-z0-9_]+)?$/);
    }
  }
});
test('T67 a lost response: the client aborts after the function finished; a second request counts as a new row and returns 200', async () => {
  const first = await send('summary', SUMMARY());
  assert.equal(first.status, 200);
  w.advance(1000);
  const second = await send('summary', SUMMARY());
  assert.equal(second.status, 200);
  assert.equal(w.rows.length, 2);
  assert.equal(w.cfCalls(), 2);
});
test('T71 a successful render prunes rows older than 90 days (and only those); a failing prune is ignored', async () => {
  w.addRow({ ms: 10, created_at: new Date(w.now() - 91 * DAY).toISOString() });
  const keep = w.addRow({ ms: 10, created_at: new Date(w.now() - 89 * DAY).toISOString() });
  assert.equal((await send('summary', SUMMARY())).status, 200);
  assert.ok(w.rows.includes(keep));
  assert.equal(w.rows.length, 2);   // the kept row and this render's own row
  assert.ok(!w.rows.some((r) => Date.parse(r.created_at) < w.now() - 90 * DAY));
  // a prune that throws changes nothing about the reply
  w = createWorld(); w.fail.deleteThrow = true;
  w.addRow({ ms: 10, created_at: new Date(w.now() - 91 * DAY).toISOString() });
  assert.equal((await send('summary', SUMMARY())).status, 200);
  assert.equal(w.rows.length, 2, 'the old row stays when the prune fails');
});
test('T72 the logged outcome of a limited request keeps no render for it, and a row is always marked once the render ran', async () => {
  cfNext({ status: 500, body: 'x', headers: { 'X-Browser-Ms-Used': '700' } });
  await send('summary', SUMMARY());
  assert.equal(w.rows[0].status, 'failed');
  assert.equal(w.rows[0].ms, 700);
});

/* ====================== EACH RULE ON ITS OWN (the mutation check needs every rule to be observable) ====================== */
// A refusal carries the name of the rule that fired as its `reason` (it reaches the log line, never the reply). Asserting the
// reason pins each rule down separately even where a later rule would have refused the same input anyway.
const wrapDoc = (inner, head = '') => `<!DOCTYPE html>\n<html lang="en"><head><meta charset="UTF-8">${head}</head><body class="print-summary">${inner}</body></html>`;
const reasonOf = (html, view = 'summary') => { try { H.checkSnapshot(view, html); return 'ok'; } catch (e) { return `${e.code}/${e.reason}`; } };
test('T73 each sanitizer rule fires for its own reason', () => {
  const inner = {
    event_attr: '<div onclick="x">a</div>', data_attr: '<div data-x="1">a</div>', banned_attr: '<div background="x">a</div>', attr_not_allowed: '<div foo="x">a</div>',
    attr_name: '<div 1a="x">a</div>', attr_unclosed: '<div class="abc>a</div>', attr_value: '<div class=>a</div>', bang: '<!ELEMENT x>', close_void: '<br></br>',
    comment_unterminated: '<!-- never ends', css_script_url: '<div style="x:javascript:1">a</div>', entity_value: '<p>&#0;</p>', entity_name: '<p>&foo;</p>',
    input_type: '<input type="file">', processing_instruction: '<?xml version="1.0"?>', close_name: '</ div>', lt_in_text: '<p>a < b</p>', close_shape: '</div x>',
    markup_in_text_element: '<textarea><b></b></textarea>',
  };
  for (const [reason, frag] of Object.entries(inner)) assert.match(reasonOf(wrapDoc(frag)), new RegExp(`/${reason}$`), `${reason}: ${frag}`);
  assert.equal(reasonOf(wrapDoc('<textarea><!-- c --></textarea>')), 'unsafe_html/markup_in_text_element');
  assert.equal(reasonOf(wrapDoc('<style>a{}</style x>')), 'unsafe_html/style_close');
  assert.equal(reasonOf(wrapDoc('<style>a{}<b></b></style>')), 'unsafe_html/style_lt');
  assert.equal(reasonOf(wrapDoc('', '<meta charset="a b">')).replace(/^[^/]*\//, ''), 'meta_charset');
  assert.equal(reasonOf(wrapDoc('', '<meta>')), 'unsafe_html/meta_attrs');
  assert.equal(reasonOf('<!DOCTYPE html><div>x</div>'), 'unsafe_html/root_element');
  assert.equal(reasonOf('<!DOCTYPE html>abc<html><head></head><body class="print-summary"></body></html>'), 'unsafe_html/text_at_root');
  assert.equal(reasonOf('<!DOCTYPE html><html><head></head><body class="print-summary"><div>x</div></body>'), 'unsafe_html/unclosed_elements');
  assert.equal(reasonOf('<!DOCTYPE html><html><head></head><body class="print-summary"><div'), 'unsafe_html/tag_unclosed');
  assert.equal(reasonOf(wrapDoc('<div>ok</div>')), 'ok');
});
test('T74 every tag outside the allowlist is refused, bare and with attributes (script, iframe, link, base, object, embed, video, audio, math, image, frame, form, button, canvas, template, noscript, foreignObject)', () => {
  for (const t of ['script', 'iframe', 'base', 'object', 'embed', 'video', 'audio', 'math', 'image', 'frame', 'frameset', 'form', 'button', 'canvas', 'template', 'noscript', 'foreignObject', 'applet', 'portal', 'dialog', 'details', 'marquee', 'bgsound', 'keygen', 'source', 'track', 'param', 'slot', 'style2', 'x-custom', 'animate', 'set', 'filter', 'mask', 'pattern', 'defs', 'lineargradient', 'text', 'tspan', 'switch']) {
    assert.equal(reasonOf(wrapDoc(`<${t}></${t}>`)), 'unsafe_html/tag_not_allowed', t);
    assert.equal(reasonOf(wrapDoc(`<${t} class="x">y</${t}>`)), 'unsafe_html/tag_not_allowed', t + ' with attributes');
  }
  // <link> has its own, earlier rule (an external stylesheet is the commonest mistake, so it gets the external_resource answer)
  assert.equal(reasonOf(wrapDoc('<link rel="stylesheet" href="x">')), 'external_resource/link_tag');
});
test('T75 shape limits: nesting of 64 passes and 65 is refused; 20,000 elements pass and 20,001 are refused', () => {
  const deep = (k) => wrapDoc('<div>'.repeat(k) + 'x' + '</div>'.repeat(k));
  assert.equal(H.checkSnapshot('summary', deep(62)).maxDepth, 64);
  assert.equal(reasonOf(deep(62)), 'ok');
  assert.equal(reasonOf(deep(63)), 'unsafe_html/too_deep');
  const base = H.checkSnapshot('summary', wrapDoc('')).elementCount;
  assert.equal(reasonOf(wrapDoc('<span></span>'.repeat(20000 - base))), 'ok');
  assert.equal(reasonOf(wrapDoc('<span></span>'.repeat(20001 - base))), 'unsafe_html/too_many_elements');
});
test('T76 an embedded image is 400,000 characters at most, in an img src and in a CSS url(): 400,000 passes, 400,001 is refused', () => {
  const uri = (len) => 'data:image/png;base64,' + 'A'.repeat(len - 'data:image/png;base64,'.length);
  assert.equal(reasonOf(wrapDoc(`<img src="${uri(400000)}" alt="">`)), 'ok');
  assert.equal(reasonOf(wrapDoc(`<img src="${uri(400001)}" alt="">`)), 'unsupported_image/img_size');
  assert.equal(reasonOf(wrapDoc(`<div style="background-image:url(${uri(400000)})"></div>`)), 'ok');
  assert.equal(reasonOf(wrapDoc(`<div style="background-image:url(${uri(400001)})"></div>`)), 'unsafe_html/css_url');
});
test('T77 the sign-in answer is judged by its status AND its shape: an error status with a user in the body, a 200 with no id, a bad id or an anonymous user: all 401', async () => {
  w.fail.authStatus = 401;
  let r = await send('summary', SUMMARY());
  assert.equal(r.status, 401);
  assert.equal(w.cfCalls(), 0);
  for (const b of [{}, null, { id: 'not-a-uuid' }, { id: 42 }, { id: UID_A, is_anonymous: true }]) {
    w = createWorld(); w.fail.authBody = b;
    r = await send('summary', SUMMARY());
    assert.equal(r.status, 401, JSON.stringify(b));
    assert.equal(w.cfCalls(), 0);
  }
});
test('T78 the plan lookup answers with an error status but a Pro-looking row: 403 pro_check_failed, never a pass', async () => {
  w.fail.profileStatus = 500;
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 403);
  assert.equal((await body(r)).error, 'pro_check_failed');
  assert.equal(w.cfCalls(), 0);
});
test('T79 a NUL byte inside the JSON text is its own refusal (parseEnvelope), as is a NUL inside the html string', () => {
  const enc = (s) => new TextEncoder().encode(s);
  const why = (bytes) => { try { H.parseEnvelope(bytes); return 'ok'; } catch (e) { return `${e.code}/${e.reason}`; } };
  assert.equal(why(enc('{"html":"a\u0000b","view":"summary"}'.replace('\\u0000', '\u0000'))), 'bad_request/nul');
  assert.equal(why(enc('{"html":"a\\u0000b","view":"summary"}')), 'bad_request/nul_html');
  assert.equal(why(enc('{"html":"<p>x</p>","view":"summary"}')), 'ok');
});
test('T80 a 200 that is not a PDF at the magic bytes is refused even when page objects follow; a PDF with no page, two page roots or a zero count is refused', async () => {
  const good = makePdf(3, 5000);
  const wrongMagic = new Uint8Array(good); wrongMagic.set(new TextEncoder().encode('HELLO'), 0);
  cfNext({ status: 200, body: wrongMagic });
  const r = await send('summary', SUMMARY());
  assert.equal(r.status, 502);
  assert.ok(logged.some((l) => /not_pdf|reason=not_pdf/.test(l)));
  const text = (u8) => Buffer.from(u8).toString('latin1');
  const twoRoots = new TextEncoder().encode(text(good).replace('trailer', '9 0 obj\n<< /Type /Pages /Kids [] /Count 3 >>\nendobj\ntrailer'));
  assert.equal(H.countPdfPages(good), 3);
  assert.equal(H.countPdfPages(twoRoots), null, 'two root page trees are ambiguous');
  assert.equal(H.countPdfPages(makePdf(0)), null, 'a PDF with no page is not a result');
});
test('T81 boundaries of the windows: a row 59.9 s old counts for the minute and 60.1 s does not; a started row of 149.5 s counts for the budget and 150.5 s does not; 1000 other rows plus this one is the global row cap', async () => {
  for (const [age, status] of [[59900, 429], [60100, 200]]) {
    w = createWorld();
    for (let i = 0; i < 3; i++) w.addRow({ user_id: UID_A, ms: 10, created_at: new Date(w.now() - age).toISOString() });
    assert.equal((await send('summary', SUMMARY())).status, status, `three rows ${age} ms old`);
  }
  // 476,500 ms of finished renders + this request's own started row (3000) = 479,500 < 480,000: only a fresh started row tips it over
  for (const [age, status] of [[149500, 503], [150500, 200]]) {
    w = createWorld();
    w.addRow({ ms: 476500 });
    w.addRow({ status: 'started', ms: null, created_at: new Date(w.now() - age).toISOString() });
    assert.equal((await send('summary', SUMMARY())).status, status, `a started row ${age} ms old`);
  }
  w = createWorld();
  for (let i = 0; i < 1000; i++) w.addRow({ ms: 1 });
  assert.equal((await send('summary', SUMMARY())).status, 503, '1000 rows plus the new one is 1001: busy_today');
});
test('T82 retention: a row 90.5 days old is pruned and one 89.5 days old is kept', async () => {
  const gone = w.addRow({ ms: 10, created_at: new Date(w.now() - 90.5 * DAY).toISOString() });
  const kept = w.addRow({ ms: 10, created_at: new Date(w.now() - 89.5 * DAY).toISOString() });
  assert.equal((await send('summary', SUMMARY())).status, 200);
  assert.ok(!w.rows.includes(gone));
  assert.ok(w.rows.includes(kept));
});
test('T83 Cloudflare timing: each call is armed with a 35,000 ms abort timer; an attempt starts with exactly 15 s of the 100 s left and not with less', async () => {
  cfNext({ status: 200, body: makePdf(2, 5000) });
  assert.equal((await send('summary', SUMMARY())).status, 200);
  assert.deepEqual(w.timers, [35000]);
  for (const [used, calls] of [[84000, 2], [84001, 1]]) {
    w = createWorld();
    cfNext({ status: 429, body: 'slow', headers: { 'Retry-After': '1' }, advance: used });   // the 1 s Retry-After wait follows: 85,000 resp. 85,001 ms gone
    cfNext({ status: 200, body: makePdf(2, 5000) });
    await send('summary', SUMMARY());
    assert.equal(w.cfCalls(), calls, `${used} ms used by the first call`);
  }
});

test('T84 CSS time bombs: 2.4 MB of "url(", "url(x)", "url(url(", quoted strings and empty comments inside a <style> are judged in under 500 ms each (the comment scan is linear)', () => {
  const page = (css) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>E</title><style>a{b:${css}}</style></head><body class="print-summary"><p>x</p></body></html>`;
  const bombs = { open_url: 'url('.repeat(600000), closed_url: 'url(x)'.repeat(400000), nested_url: 'url(url('.repeat(300000) + ')', strings: '"a" '.repeat(600000), comments: '/**/'.repeat(600000) };
  for (const [name, css] of Object.entries(bombs)) {
    const html = page(css);
    const t0 = performance.now();
    try { H.checkSnapshot('summary', html); } catch { /* refused is fine; slow is not */ }
    const ms = performance.now() - t0;
    assert.ok(ms < 500, `${name}: ${ms.toFixed(0)} ms`);
  }
});

test('T85 the 90-day prune runs exactly once for every request that wrote a log row, whatever its outcome, and never for a request refused before the insert; a failing prune changes nothing', async () => {
  const deletes = () => w.calls.filter((c) => c.method === 'DELETE');
  const cutoff = () => `estimate_pdf_renders?created_at=lt.${encodeURIComponent(new Date(w.now() - 90 * DAY).toISOString())}`;
  const cases = {
    'a 200 success': { status: 200, setup: () => {} },
    'b 429 per minute': { status: 429, setup: () => { for (let i = 0; i < 3; i++) w.addRow({ user_id: UID_A, ms: 10 }); } },
    'c 503 busy_today': { status: 503, setup: () => { for (let i = 0; i < 1000; i++) w.addRow({ ms: 1 }); } },
    'd 502 Cloudflare 500': { status: 502, setup: () => cfNext({ status: 500, body: 'x' }) },
  };
  for (const [name, c] of Object.entries(cases)) {
    for (const mode of ['clean', 'throws', 'answers 500']) {
      w = createWorld();
      c.setup();
      if (mode === 'throws') w.fail.deleteThrow = true;
      if (mode === 'answers 500') { const real = w.fetch; w.fetch = async (url, init = {}) => { if ((init.method || 'GET') !== 'DELETE') return real(url, init); w.calls.push({ method: 'DELETE', url: String(url) }); return new Response('boom', { status: 500 }); }; }
      const res = await send('summary', SUMMARY());
      assert.equal(res.status, c.status, `${name} (${mode}): status`);
      const b = await body(res);
      if (c.status === 200) assert.ok(typeof b.pdfBase64 === 'string' && !('error' in b), `${name} (${mode}): a PDF reply`);
      else assert.ok(typeof b.error === 'string' && !('pdfBase64' in b), `${name} (${mode}): an error reply`);
      assert.equal(deletes().length, 1, `${name} (${mode}): exactly one delete`);
      assert.ok(deletes()[0].url.endsWith(`/rest/v1/${cutoff()}`), `${name} (${mode}): the cutoff is now minus 90 days to the millisecond (${deletes()[0].url})`);
    }
  }
  // refused before the insert: no delete at all
  const refusedBefore = {
    'bad JSON 400': () => send('summary', null, { raw: '{nope' }),
    'leak phrase 422': () => send('summary', SUMMARY('<table><tbody><tr><td class="col-cost">12.00</td></tr></tbody></table>')),
    'Free user 403': () => send('summary', SUMMARY(), { token: 'tokF' }),
    'no Authorization 401': () => send('summary', SUMMARY(), { token: null }),
  };
  for (const [name, go] of Object.entries(refusedBefore)) {
    w = createWorld();
    const res = await go();
    assert.ok([400, 401, 403, 422].includes(res.status), `${name}: got ${res.status}`);
    assert.equal(w.rows.length, 0, `${name}: no row`);
    assert.equal(deletes().length, 0, `${name}: no delete`);
  }
  w = createWorld();
  assert.equal((await send('summary', null, { method: 'OPTIONS' })).status, 204);
  assert.equal(deletes().length, 0, 'OPTIONS: no delete');
});

test('T86 a comment opener inside an unquoted url( ... ) is refused (css_url_comment): a browser reads it as part of the address, so stripping it as a comment would hide a live external url', () => {
  const css = (c) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>E</title><style>${c}</style></head><body class="print-summary"><p>x</p></body></html>`;
  // browser view: the first url() ends at its ")", so the second url() is live; a comment-stripper that starts at the "/*" inside the first one would swallow it
  const bypass = 'a{b:url(data:image/png;base64,AAAA/*)} x{y:url(http://evil.test/p.png)} z{w:1} /* c */';
  assert.equal(reasonOf(css(bypass)), 'unsafe_html/css_url_comment');
  assert.equal(reasonOf(css('a{b:URL( x/*y*/z )}')), 'unsafe_html/css_url_comment', 'upper case, spaces');
  assert.equal(reasonOf(css('a{b:url(x/*y')), 'unsafe_html/css_url_comment', 'an unclosed url( runs to the end of the text');
  // the same opener outside any url( is an ordinary comment, and a url( without one is judged by the url rules only
  assert.equal(reasonOf(css('a{b:c} /* note */ d{e:f}')), 'ok');
  assert.equal(reasonOf(css('a{b:url(data:image/png;base64,AAAA)} /* note */')), 'ok');
});

test('T87 a comment opener inside an unquoted url( ... ) hides a live external url from a naive stripper: refused as css_url_comment', () => {
  const css = 'a{b:url(#x/*)} b{background:url(http://evil.test/p.png)} /* c */ )';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>E</title><style>${css}</style></head><body class="print-summary"><p>x</p></body></html>`;
  assert.equal(reasonOf(html), 'unsafe_html/css_url_comment');
});

/* ====================== GOLDEN CORPUS (T68) ====================== */
test('T68 the real snapshot bodies of the QA estimate (three views, Free, Pro no-logo) pass once the contract is applied; a snapshot with its scripts, links and onerror attributes left in is refused', async (t) => {
  const dir = process.env.ESTIMATE_PDF_CORPUS;
  if (!dir || !existsSync(dir)) { t.skip('SKIPPED: ESTIMATE_PDF_CORPUS is not set'); console.error('SKIPPED T68: ESTIMATE_PDF_CORPUS is not set'); return; }
  const lib = await import('./estimate_pdf_corpus_lib.mjs');
  const items = lib.loadCorpus(dir);
  assert.ok(items.length >= 3, 'at least the three QA bodies');
  for (const it of items) {
    const cleaned = lib.applyContract(it.html, it.view);
    H.checkSnapshot(it.view, cleaned);                              // must not throw
    w = createWorld();
    const r = await send(it.view, cleaned);
    assert.equal(r.status, 200, `${it.name}: ${await r.clone().text()}`);
    assert.equal(cfJson().html, cleaned);
    w = createWorld();
    const raw = await send(it.view, it.html);
    assert.ok([400, 413, 422].includes(raw.status), `${it.name}: the uncleaned snapshot must be refused (${raw.status})`);
  }
  // the matching negative: a snapshot rebuilt from the current page with its scripts, links and onerror left in
  const dirty = lib.dirtySnapshot(items[0].html, items[0].view);
  w = createWorld();
  await refuseClean(await send(items[0].view, dirty), 400, ['unsafe_html', 'external_resource']);
});
