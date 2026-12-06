// Two proofs with the REAL fetch (nothing leaves this PC: both servers listen on 127.0.0.1):
//  A1  a manual redirect works with the real fetch: a test-only wrapper (defined HERE, not in the handler) rewrites a public-looking fake host to a local http server.
//  CERT a self-signed https server is refused by the platform default (Node's): certificate checking is never turned off. The certificate is made at test time with openssl
//       into a temp folder; no certificate file is committed. This proves NODE's default only; Deno's was proved by Sentinel and the hosted runtime stays unproven until a live test.
//   node --test tools/verify/logo_import_real_fetch.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createWorld, SUPA, png } from './logo_import_fakes.mjs';

const H = await import(process.env.LOGO_IMPORT_HANDLER ? (await import('node:url')).pathToFileURL(process.env.LOGO_IMPORT_HANDLER).href : new URL('../../supabase/functions/logo-import/handler.ts', import.meta.url).href);   // LOGO_IMPORT_HANDLER=<copy of handler.ts>: the mutation script runs the tests against a mutant
const listen = (srv) => new Promise((res) => srv.listen(0, '127.0.0.1', () => res(srv.address().port)));
const send = (w, deps) => H.handle(new Request(SUPA + '/functions/v1/logo-import', { method: 'POST', headers: { Authorization: 'Bearer tokA', Origin: 'https://chemcalc.co' } }), deps);

test('A1: the real fetch with redirect: "manual" returns the 302 and its Location, and the function follows it by hand, hop by hop, through the address check', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url === '/start') { res.writeHead(302, { Location: 'https://cdn.logos.example.org/final.png' }); res.end(); }
    else if (req.url === '/final.png') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(Buffer.from(png(30, 30, 500))); }
    else { res.writeHead(404); res.end(); }
  });
  const port = await listen(srv);
  try {
    const w = createWorld(); w.host('cdn.logos.example.org', ['93.184.216.40']);
    w.setAddress('https://logos.example.org/start');
    const wrapper = (url, init) => {
      if (String(url).startsWith(SUPA + '/')) return w.fetch(url, init);
      const u = new URL(url);
      assert.ok(u.hostname === 'logos.example.org' || u.hostname === 'cdn.logos.example.org', 'only the two fake hosts are rewritten: ' + u.hostname);
      return fetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`, init);   // the REAL fetch, manual redirect, real signal
    };
    const r = await send(w, w.deps({ fetch: wrapper }));
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal((await r.json()).status, 'copied');
    assert.deepEqual(seen, ['/start', '/final.png'], 'the real server saw the first request and the hand-followed second one');
    assert.equal(w.uploads[0].type, 'image/png');
    // and a real redirect to a private address is refused before the second request is made
    seen.length = 0;
    srv.removeAllListeners('request');
    srv.on('request', (req, res) => { seen.push(req.url); res.writeHead(302, { Location: 'https://10.0.0.5/x.png' }); res.end(); });
    const w2 = createWorld(); w2.setAddress('https://logos.example.org/start');
    const r2 = await send(w2, w2.deps({ fetch: (url, init) => (String(url).startsWith(SUPA + '/') ? w2.fetch(url, init) : fetch(`http://127.0.0.1:${port}${new URL(url).pathname}`, init)) }));
    assert.equal(r2.status, 400); assert.equal((await r2.json()).error, 'blocked'); assert.deepEqual(seen, ['/start']);
  } finally { srv.close(); }
});

const openssl = spawnSync('openssl', ['version'], { encoding: 'utf8' });
test('CERT: a REAL fetch to a local self-signed https server fails, directly and through the function (certificate checking is never turned off)', { skip: openssl.status !== 0 ? 'SKIPPED: openssl is not installed' : false }, async () => {
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0', 'the environment must not switch certificate checking off');
  const dir = mkdtempSync(join(tmpdir(), 'logo-cert-'));
  try {
    const gen = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { encoding: 'utf8' });
    assert.equal(gen.status, 0, gen.stderr);
    const srv = https.createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (req, res) => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(Buffer.from(png())); });
    const port = await listen(srv);
    try {
      await assert.rejects(() => fetch(`https://localhost:${port}/x.png`), (e) => { assert.ok(/fetch failed/.test(e.message)); assert.match(String(e.cause?.code ?? e.cause?.message), /SELF_SIGNED|UNABLE_TO_VERIFY|CERT/); return true; }, 'the platform default refuses the self-signed certificate');
      const w = createWorld(); w.setAddress('https://logos.example.org/x.png');
      const r = await send(w, w.deps({ fetch: (url, init) => (String(url).startsWith(SUPA + '/') ? w.fetch(url, init) : fetch(`https://localhost:${port}${new URL(url).pathname}`, init)) }));
      assert.equal(r.status, 502); const b = await r.json(); assert.equal(b.error, 'fetch_failed');
      assert.equal(w.log[0].reason, 'fetch_refused'); assert.equal(w.objects.size, 0, 'nothing was stored');
    } finally { srv.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
