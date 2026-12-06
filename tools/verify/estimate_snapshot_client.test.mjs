// Unit tests of the Add to Trello snapshot helpers in testing/trello.js (Stage 3).   node --test tools/verify/estimate_snapshot_client.test.mjs
// The helper section of trello.js (from "var _PDF_FUNCTION" to the "Blob to base64" banner) runs in a vm context, the same way
// trello_print_capture.test.mjs runs the old code. No browser, no network.
// ESTIMATE_BOOTSTRAP_CSS=<path of bootstrap 5.3.0 bootstrap.min.css> adds the Bootstrap pass of P7 (prints SKIPPED when unset).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('../../', import.meta.url);
const src = readFileSync(new URL('testing/trello.js', ROOT), 'utf8');
const a = src.indexOf('var _PDF_FUNCTION'), b = src.indexOf('/* -- Blob to base64');
assert.ok(a > 0 && b > a, 'helper section found in trello.js');
const ctx = vm.createContext({ atob, btoa, TextEncoder, AbortController, console, setTimeout, clearTimeout, document: { getElementById: () => null } });
vm.runInContext(src.slice(a, b), ctx);
const H = await import(new URL('supabase/functions/estimate-pdf/handler.ts', ROOT).href);
const BS = String.fromCharCode(92);

const mq = (q) => ctx._snapMediaQueryList(q);

test('P7 media: width conditions are decided at 720 px, the media TYPE and other features stay', () => {
  assert.equal(mq('(min-width: 768px)'), 'not all');
  assert.equal(mq('(min-width: 720px)'), 'all');
  assert.equal(mq('(min-width: 576px)'), 'all');
  assert.equal(mq('(max-width: 767.98px)'), 'all');
  assert.equal(mq('(max-width: 719px)'), 'not all');
  assert.equal(mq('(max-width: 720px)'), 'all');
  assert.equal(mq('screen and (min-width: 768px)'), 'not all');
  assert.equal(mq('screen and (max-width: 767.98px)'), 'screen');
  assert.equal(mq('print and (min-width: 768px)'), 'not all');
  assert.equal(mq('print'), 'print');
  assert.equal(mq('screen'), 'screen');
  assert.equal(mq('print and (min-resolution: 2dppx)'), 'print and (min-resolution: 2dppx)');
  assert.equal(mq('(prefers-reduced-motion: reduce)'), '(prefers-reduced-motion: reduce)');
  assert.equal(mq('(min-width: 40em)'), 'all');   // 40em = 640 px
});

test('P7 media: em and rem count as 16 px', () => {
  assert.equal(mq('(min-width: 45em)'), 'all');       // 720 px: true
  assert.equal(mq('(min-width: 46em)'), 'not all');    // 736 px
  assert.equal(mq('(max-width: 44.99em)'), 'not all');
});

test('P7 media: range syntax', () => {
  assert.equal(mq('(width >= 768px)'), 'not all');
  assert.equal(mq('(width < 768px)'), 'all');
  assert.equal(mq('(768px <= width)'), 'not all');
  assert.equal(mq('(500px <= width <= 900px)'), 'all');
  assert.equal(mq('(800px <= width <= 900px)'), 'not all');
  assert.equal(mq('screen and (width > 600px)'), 'screen');
});

test('P7 media: comma lists, and / or / not', () => {
  assert.equal(mq('(min-width: 768px), print'), 'not all, print');
  assert.equal(mq('screen and (min-width: 768px), screen and (max-width: 900px)'), 'not all, screen');
  assert.equal(mq('(min-width: 768px) or (max-width: 900px)'), 'all');
  assert.equal(mq('(min-width: 768px) or (min-width: 900px)'), 'not all');
  assert.equal(mq('not all and (min-width: 768px)'), 'all');
  assert.equal(mq('not print'), 'not print');
  assert.equal(mq('not (min-width: 768px)'), 'all');
  assert.equal(mq('print and (min-width: 576px) and (min-resolution: 2dppx)'), 'print and (min-resolution: 2dppx)');
  assert.equal(mq('(min-width: 576px) and (min-resolution: 2dppx)'), '(min-resolution: 2dppx)');
});

test('P7 rewrite: rules inside a true media block are kept (not nested away), false ones become "not all", nested @media inside @supports', () => {
  const css = '@media (min-width: 768px){.a{color:red}} @media (max-width: 767.98px){.b{color:blue}} @supports (display:grid){@media (min-width: 768px){.c{color:green}} @media print{.d{color:black}}}';
  const r = ctx._snapRewriteCss(css);
  assert.match(r.css, /@media not all\s*\{\s*\.a/);
  assert.match(r.css, /@media all\s*\{\s*\.b/);
  assert.match(r.css, /@supports \(display:\s*grid\)\s*\{[^]*@media not all\s*\{\s*\.c[^]*@media print\s*\{\s*\.d/);
  assert.equal(r.stats.mediaEvaluated, 3);   // the three width queries; "print" needs no evaluation
});

test('P7 rewrite: at-rules outside media/page/keyframes/supports are removed, @import and @charset and @font-face and @namespace never survive', () => {
  const css = '@charset "utf-8"; @import url("x.css"); @namespace svg url(http://www.w3.org/2000/svg); @font-face{font-family:F;src:url(f.woff2)} @-webkit-keyframes k{from{opacity:0}to{opacity:1}} @keyframes k2{from{opacity:0}} .a{color:red} @page{margin:0.5in}';
  const r = ctx._snapRewriteCss(css);
  assert.ok(!/@import|@charset|@namespace|@font-face/.test(r.css), r.css);
  assert.ok(r.css.includes('.a') && r.css.includes('@page') && r.css.includes('@keyframes k2'));
});

test('P7 rewrite: url() that is not a base64 image or a #fragment drops the declaration only; data images and fragments stay', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const css = `.a{background:url(http://x.test/p.png);color:red} .b{background:url("${png}")} .c{fill:url(#grad)} .d{background:url('data:image/svg+xml;utf8,<svg/>')} .e{color:blue}`;
  const r = ctx._snapRewriteCss(css);
  assert.ok(!/x\.test|svg\+xml/.test(r.css), r.css);
  assert.ok(/\.a\s*\{\s*color:\s*red/.test(r.css), 'the other declaration of the rule stays');
  assert.ok(r.css.includes(png) && r.css.includes('url(#grad)') && /\.e\s*\{\s*color:\s*blue/.test(r.css));
  assert.equal(r.stats.dropped, 2);
});

test('P7 rewrite: backslash escapes are decoded in strings; an escape that cannot be decoded safely drops the declaration', () => {
  const r1 = ctx._snapRewriteCss('.a::before{content:"' + BS + 'f101"} .b{color:red}');
  assert.ok(!r1.css.includes(BS), r1.css);
  assert.ok(r1.css.includes('') && /\.b\s*\{\s*color:\s*red/.test(r1.css));
  const r2 = ctx._snapRewriteCss('.a{content:"' + BS + '22 x"} .b{color:red}');   // decodes to a double quote: unusable
  assert.ok(!r2.css.includes(BS) && !r2.css.includes('x"'), r2.css);
  assert.ok(/\.b\s*\{\s*color:\s*red/.test(r2.css));
  const r3 = ctx._snapRewriteCss('.a' + BS + ':b{color:red} .c{color:blue}');   // an escape outside a string
  assert.ok(!r3.css.includes(BS), r3.css);
});

test('P7 rewrite: comments are stripped the way a browser does (a slash-star inside a string or an unquoted url( is not a comment)', () => {
  const r = ctx._snapRewriteCss('/* one */ .a{content:"/* not a comment */"} /* two */ .b{color:red}');
  assert.ok(r.css.includes('/* not a comment */') === false || r.css.includes('"/* not a comment */"'), r.css);
  assert.ok(!/\bone\b|\btwo\b/.test(r.css));
  assert.throws(() => ctx._snapStripCssComments('.a{color:red} /* never closed'), /./);
  assert.throws(() => ctx._snapStripCssComments('.a{content:"never closed}'), /./);
});

test('P7 the real testing/style.css and Bootstrap come out clean and the real handler accepts them', () => {
  const page = (css) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>E</title><style>${css}</style></head><body class="print-summary"><p>x</p></body></html>`;
  const files = [['testing/style.css', new URL('testing/style.css', ROOT)]];
  if (process.env.ESTIMATE_BOOTSTRAP_CSS && existsSync(process.env.ESTIMATE_BOOTSTRAP_CSS)) files.push(['bootstrap 5.3.0', process.env.ESTIMATE_BOOTSTRAP_CSS]);
  else console.log('SKIPPED: bootstrap pass (set ESTIMATE_BOOTSTRAP_CSS)');
  for (const [name, f] of files) {
    const out = ctx._snapRewriteCss(readFileSync(f, 'utf8')).css;
    assert.ok(!out.includes(BS), name + ': backslash');
    assert.ok(!/@import|@font-face|@charset|@namespace/.test(out), name + ': forbidden at-rule');
    const urls = out.match(/url\([^)]*\)/gi) || [];
    for (const u of urls) assert.ok(/^url\((?:#[^)]*|['"]?data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+\/=]*['"]?)\)$/i.test(u), name + ': url ' + u.slice(0, 60));
    assert.doesNotThrow(() => H.checkSnapshot('summary', page(out)), name + ': handler');
  }
});

test('P7 inline style attributes go through the same cleaning', () => {
  assert.equal(ctx._snapCleanInlineStyle('color:red;background:url(http://x.test/a.png)').replace(/;$/, ''), 'color:red');
  assert.equal(ctx._snapCleanInlineStyle('display:table-cell !important;width:0'), 'display:table-cell !important; width:0;');
});

test('logo: the type comes from the first bytes, never from a header; only PNG, JPEG, GIF and WebP', () => {
  const k = (...bytes) => ctx._snapLogoKind(Uint8Array.from([...bytes, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, Math.max(bytes.length, 12))));
  assert.equal(k(0x89, 0x50, 0x4e, 0x47), 'png');
  assert.equal(k(0xff, 0xd8, 0xff, 0xe0), 'jpeg');
  assert.equal(k(0x47, 0x49, 0x46, 0x38, 0x39, 0x61), 'gif');
  assert.equal(k(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50), 'webp');
  assert.equal(k(0x3c, 0x73, 0x76, 0x67), null);                       // <svg
  assert.equal(k(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45), null);   // RIFF WAVE
  assert.equal(ctx._snapLogoKind(Uint8Array.from([0x89, 0x50])), null);   // too short
});

test('logo: data: URIs are sniffed too, and over 400,000 characters is omitted', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const ok = await ctx._snapLogo('data:image/jpeg;base64,' + png);   // claimed JPEG, really PNG: the bytes win
  assert.equal(ok.src, 'data:image/png;base64,' + png);
  assert.deepEqual({ ...await ctx._snapLogo('') }, { none: true });
  assert.match((await ctx._snapLogo('data:image/svg+xml;base64,PHN2Zy8+AAAAAAAAAAAA')).omit, /PNG, JPEG, GIF or WebP/);
  const big = 'data:image/png;base64,' + png.slice(0, 20) + 'A'.repeat(400000);
  assert.match((await ctx._snapLogo(big)).omit, /too large/);
});

test('answer-to-message mapping: the server message, the trello { error } shape, a short sentence; never a URL or a token', () => {
  const r = ctx._pdfReasonText;
  assert.equal(r(503, { error: 'busy', message: 'PDF making is busy. Please try again in a minute.' }), 'PDF making is busy. Please try again in a minute');
  assert.match(r(422, { error: 'leak_check', message: 'x' }), /"Gross Profit", "Markup %", "Your Cost"/);
  assert.match(r(422, { error: 'leak_check' }), /reword it/);
  assert.equal(r(500, { error: 'Something odd https://secret.test/x?key=1 happened' }), 'something odd happened');
  assert.ok(!/https?:|abcdefghijklmnopqrstuvwxyz012345/.test(r(500, { error: 'tok abcdefghijklmnopqrstuvwxyz012345 x' })));
  assert.equal(r(502, null), 'the PDF service is not available right now');
  assert.equal(r(401), 'you are not signed in');
  assert.equal(r(413), 'the estimate page is too large');
  assert.equal(r(429), 'too many PDFs just now, wait a minute');
  assert.equal(r(0, null, 'TypeError'), 'no connection to the PDF service');
  assert.equal(r(0, null, 'AbortError'), 'it took too long');
  assert.equal(r(0, null, 'timeout'), 'it took too long');
});

test('popup choices and file labels (D2, D3)', () => {
  assert.equal(ctx._pdfChoices('summary'), null);
  assert.deepEqual([...ctx._pdfChoices('itemized')].map((c) => [c.view, c.label]), [['itemized', 'Attach Itemized (current view)'], ['summary', 'Attach Summary instead']]);
  assert.deepEqual([...ctx._pdfChoices('internal')].map((c) => [c.view, c.label]), [['internal', 'Attach Internal Copy (current view)'], ['itemized', 'Attach Itemized instead'], ['summary', 'Attach Summary instead']]);
  assert.equal(ctx._PDF_INTERNAL_WARNING, 'This copy shows your wholesale cost and markup for every material. Everyone on the Trello board can read the card.');
  assert.deepEqual(['summary', 'itemized', 'internal'].map(ctx._pdfFileLabel), ['', 'Itemized', 'Internal']);
  assert.deepEqual(['summary', 'itemized', 'internal', 'bogus', undefined].map(ctx._snapView), ['summary', 'itemized', 'internal', 'summary', 'summary']);
});

test('the client allowlists match handler.ts (the one documented exception: hidden is a server-only global attribute)', () => {
  const same = (client, server, what) => assert.deepEqual([...client].sort(), [...server].sort(), what);   // [...x] gives a main-realm array
  same(ctx._SNAP_TAGS, H.TAGS, 'tags');
  same(ctx._SNAP_SVG_TAGS, H.SVG_TAGS, 'svg tags');
  same(ctx._SNAP_GLOBAL_ATTRS.concat(['hidden']), H.GLOBAL_ATTRS, 'global attributes (+ hidden)');
  same(ctx._SNAP_INPUT_TYPES, H.INPUT_TYPES, 'input types');
  same(ctx._SNAP_AT_RULES, H.AT_RULES, 'at-rules');
  same(ctx._SNAP_LEAK_CLASSES, H.LEAK_CLASSES, 'leak classes');
  same(ctx._SNAP_LEAK_IDS, H.LEAK_IDS, 'leak ids');
});
