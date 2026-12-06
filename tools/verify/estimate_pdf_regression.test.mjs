// Regression tests for Sentinel's two blocking findings on c4c1a8e. Save as tools/verify/estimate_pdf_regression.test.mjs.
// Run: node --test tools/verify/estimate_pdf_regression.test.mjs   (ESTIMATE_PDF_HANDLER=<handler.ts> tests a copy instead).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const H = await import(process.env.ESTIMATE_PDF_HANDLER ? pathToFileURL(resolve(process.env.ESTIMATE_PDF_HANDLER)).href : new URL('../../supabase/functions/estimate-pdf/handler.ts', import.meta.url).href);
const F = await import('./estimate_pdf_fakes.mjs');
const page = (css, extra = '') => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>E</title><style>${css}</style></head><body class="print-summary">${extra}<p>x</p></body></html>`;
const refused = (html) => { try { H.checkSnapshot('summary', html); return false; } catch (e) { return e && e.status ? e.status : true; } };

test('F1 a comment opener inside a CSS string does not hide a live url()', () => {
  assert.ok(refused(page('a{content:"/*"} b{background:url(http://evil.test/p.png)} c{content:"*/"}')));
  assert.ok(refused(page("a{content:'/*'} b{background:url(http://evil.test/p.png)} c{content:'*/'}")));
  assert.ok(refused(page('a{content:"/*"} @font-face{font-family:x;src:url(http://evil.test/f.woff)} c{content:"*/"}')));
  assert.ok(refused(page('a{color:red}', '<div style=\'a:"/*";background:url(http://evil.test/p.png);b:"*/"\'>x</div>')));
});
test('F1 an unterminated string, or "/*" inside an unquoted url(), is refused', () => {
  assert.ok(refused(page('a{content:"abc} b{color:red}')));
  assert.ok(refused(page('a{background:url(data:image/png;base64,AAAA/*AAAA)}')));
});
test('F1 normal CSS still passes: real comments, strings without comment openers, data: images, fragments', () => {
  assert.equal(refused(page('/* header */ a{content:"x"} /* mid */ b{color:red}')), false);
  assert.equal(refused(page('a{font-family:"Arial","Helvetica Neue";content:\'-\'}')), false);
  assert.equal(refused(page('a{background:url(data:image/png;base64,iVBORw0KGgo=)} b{fill:url(#g)}')), false);
});
test('F1 a real comment around a url() still hides nothing', () => {
  assert.equal(refused(page('a{color:red} /* b{background:url(http://evil.test/p.png)} */')), false);   // inert in a browser too
});

const HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body class="print-summary"><p>Hello</p></body></html>';
const press = async (w) => {
  const req = new Request('https://x.test/estimate-pdf', { method: 'POST', headers: { Authorization: 'Bearer tokA', Origin: 'https://chemcalc.co', 'Content-Type': 'application/json' }, body: JSON.stringify({ view: 'summary', html: HTML }) });
  const res = await H.handle(req, { env: F.ENV, fetch: w.fetch, now: w.now, sleep: w.sleep, setTimer: w.setTimer, clearTimer: w.clearTimer });
  return res.status;
};
const iso = (w, agoMs) => new Date(w.clockMs - agoMs).toISOString();
const quiet = () => { const l = console.log, e = console.error, i = console.info, wn = console.warn; console.log = console.error = console.info = console.warn = () => {}; return () => { console.log = l; console.error = e; console.info = i; console.warn = wn; }; };
test('F2 refused rows cannot push real renders out of the per-user 100-row window', async () => {
  const w = F.createWorld();
  for (let i = 0; i < 10; i++) w.addRow({ user_id: F.UID_A, status: 'ok', ms: 1000, created_at: iso(w, 3 * 3600000 + i * 20 * 60000) });
  for (let i = 0; i < 100; i++) w.addRow({ user_id: F.UID_A, status: 'limited', ms: null, created_at: iso(w, 5 * 60000 + i * 60000) });
  const q = quiet(); let s; try { s = await press(w); } finally { q(); }
  assert.equal(s, 429);
});
test('F2 a flood of refused presses does not reopen the day cap', async () => {
  const w = F.createWorld();
  for (let i = 0; i < 10; i++) w.addRow({ user_id: F.UID_A, status: 'ok', ms: 1000, created_at: iso(w, 3 * 3600000 + i * 20 * 60000) });
  const q = quiet(); let last;
  try { for (let i = 0; i < 110; i++) { await press(w); w.advance(200); } w.advance(61000); last = await press(w); } finally { q(); }
  assert.equal(last, 429);
});
test('F2 the per-user read asks only for the statuses that count', async () => {
  const w = F.createWorld(); const q = quiet(); try { await press(w); } finally { q(); }
  const reads = w.calls.filter((c) => c.method === 'GET' && c.url.includes('/rest/v1/estimate_pdf_renders') && c.url.includes('user_id=eq.'));
  assert.ok(reads.length >= 1);
  for (const r of reads) assert.match(decodeURIComponent(r.url), /status=in\.\(started,ok,failed\)/);
});
