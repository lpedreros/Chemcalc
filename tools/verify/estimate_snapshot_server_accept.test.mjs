// P3: every snapshot the REAL client produced is answered 200 by the REAL handler (fake Cloudflare and fake database), and reaches
// Cloudflare with the html unchanged. The same pages, made dirty again, are still refused.
//   ESTIMATE_SNAP_FOLDER=<folder of snap_<fixture>_<view>_from_<page>.html files>   (estimate_snapshot_browser_check.py p1 writes them
//   when ESTIMATE_SNAP_OUT is set)       node --test tools/verify/estimate_snapshot_server_accept.test.mjs
// Prints SKIPPED when the folder is not set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorld, ENV } from './estimate_pdf_fakes.mjs';

const H = await import(new URL('../../supabase/functions/estimate-pdf/handler.ts', import.meta.url).href);
const URL_FN = 'https://proj.supabase.co/functions/v1/estimate-pdf';
const dir = process.env.ESTIMATE_SNAP_FOLDER;

function send(w, view, html) {
  const deps = { env: ENV, fetch: w.fetch, now: w.now, sleep: w.sleep, setTimer: w.setTimer, clearTimer: w.clearTimer };
  return H.handle(new Request(URL_FN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tokA', Origin: 'https://testing.chemcalc.co' },
    body: JSON.stringify({ view, html }),
  }), deps);
}

test('P3 every client snapshot is accepted (200) with the html unchanged; the same page made dirty is refused', async (t) => {
  if (!dir || !existsSync(dir)) { t.skip('SKIPPED: ESTIMATE_SNAP_FOLDER is not set'); console.error('SKIPPED P3: ESTIMATE_SNAP_FOLDER is not set'); return; }
  const files = readdirSync(dir).filter((f) => /^snap_.*\.html$/.test(f)).sort();
  assert.ok(files.length >= 15, 'at least 15 snapshots, got ' + files.length);
  const rows = [];
  for (const f of files) {
    const view = /_(summary|itemized|internal)_from_/.exec(f)[1];
    const html = readFileSync(join(dir, f), 'utf8');
    let w = createWorld();
    const res = await send(w, view, html);
    assert.equal(res.status, 200, `${f}: ${await res.clone().text()}`);
    assert.equal(w.cf.calls[w.cf.calls.length - 1].json.html, html, `${f}: the html reached Cloudflare unchanged`);
    rows.push([f, Buffer.byteLength(html), res.status]);
    // dirty again: a script, an inline handler, an external link
    for (const [what, bad] of [
      ['a script', html.replace('<body', '<script>alert(1)</script><body')],
      ['an onerror attribute', html.replace(/<div/, '<div onerror="x()"')],
      ['an external stylesheet link', html.replace('</head>', '<link rel="stylesheet" href="https://evil.test/x.css"></head>')],
    ]) {
      w = createWorld();
      const r = await send(w, view, bad);
      assert.ok([400, 413, 422].includes(r.status), `${f} + ${what}: refused (got ${r.status})`);
      assert.equal(w.cfCalls(), 0, `${f} + ${what}: Cloudflare not reached`);
    }
  }
  console.log('P3 accepted ' + rows.length + ' snapshots:\n' + rows.map((r) => '  ' + r.join(' | ')).join('\n'));
});

// The chat block: the same pages built by the Stage 3 trello.js WITHOUT the chat rule (estimate_snapshot_browser_check.py unfixed writes them
// to <ESTIMATE_SNAP_OUT>/unfixed) carry the saved chat history, and the real handler refuses every customer view with leak_check.
//   ESTIMATE_SNAP_UNFIXED=<that folder>
test('the chat block left in a snapshot is refused with leak_check (so the chat rule is what makes the snapshots pass)', async (t) => {
  const udir = process.env.ESTIMATE_SNAP_UNFIXED;
  if (!udir || !existsSync(udir)) { t.skip('SKIPPED: ESTIMATE_SNAP_UNFIXED is not set'); console.error('SKIPPED: ESTIMATE_SNAP_UNFIXED is not set'); return; }
  const files = readdirSync(udir).filter((f) => /^snap_.*\.html$/.test(f)).sort();
  assert.ok(files.length >= 15, 'at least 15 snapshots, got ' + files.length);
  const rows = [];
  for (const f of files) {
    const view = /_(summary|itemized|internal)_from_/.exec(f)[1];
    const w = createWorld();
    const res = await send(w, view, readFileSync(join(udir, f), 'utf8'));
    const body = await res.clone().json().catch(() => ({}));
    rows.push(`${f} -> ${res.status} ${body.error || ''} ${body.message || ''}`);
    if (view === 'internal') continue;   // the internal copy is not leak-checked: it is meant to show cost
    assert.equal(res.status, 422, f);
    assert.equal(body.error, 'leak_check', f);
    assert.equal(w.cfCalls(), 0, 'Cloudflare not reached');
  }
  console.log('unfixed snapshots through the real handler:\n  ' + rows.join('\n  '));
});

// A logo that needed shrinking (estimate_snapshot_browser_check.py shrink writes the snapshot): the real handler accepts it, and its one embedded image is under the cap.
//   ESTIMATE_SNAP_SHRINK=<that folder>
test('a snapshot whose logo was shrunk in the browser is accepted by the real handler, with one embedded image under the 400,000-character cap', async (t) => {
  const sdir = process.env.ESTIMATE_SNAP_SHRINK;
  if (!sdir || !existsSync(sdir)) { t.skip('SKIPPED: ESTIMATE_SNAP_SHRINK is not set'); console.error('SKIPPED: ESTIMATE_SNAP_SHRINK is not set'); return; }
  const files = readdirSync(sdir).filter((f) => /^snap_.*\.html$/.test(f));
  assert.ok(files.length >= 1, 'a snapshot file');
  for (const f of files) {
    const html = readFileSync(join(sdir, f), 'utf8');
    const imgs = [...html.matchAll(/<img[^>]*\bsrc="(data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+)"/g)].map((m) => m[1]);
    assert.equal(imgs.length, 1, f + ': one embedded image'); assert.ok(imgs[0].length <= 400000, f + ': ' + imgs[0].length + ' characters');
    const w = createWorld(); const res = await send(w, 'summary', html);
    assert.equal(res.status, 200, f + ': ' + await res.clone().text());
    assert.equal(w.cf.calls[w.cf.calls.length - 1].json.html, html, 'the html reached Cloudflare unchanged');
    const big = html.replace(imgs[0], imgs[0] + 'A'.repeat(400001 - imgs[0].length + 4));   // the same page with an image one step over the cap is refused
    const r2 = await send(createWorld(), 'summary', big); assert.ok([400, 413, 422].includes(r2.status), 'an over-cap image is refused, got ' + r2.status);
  }
});
