// node --test tools/verify/function_source_check.test.mjs
// Every .ts file under supabase/functions: no carriage return, and no invisible or look-alike space written raw
// (Unicode categories Zs, Zl, Zp, Cf other than the ordinary space: non-breaking space, zero-width space, byte-order mark ...).
// Visible characters such as an em dash in a comment stay allowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FUNCTIONS = join(ROOT, 'supabase', 'functions');
const ALLOWED_NBSP = { 'supabase/functions/estimate-pdf/handler.ts': 2 };
const INVISIBLE = /[\p{Zs}\p{Zl}\p{Zp}\p{Cf}]/u;

const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : walk(p)) : [p]; });

export function findProblems(rel, text) {
  const problems = []; let nbsp = 0;
  text.split('\n').forEach((line, i) => {
    if (line.includes('\r')) problems.push(`${rel}:${i + 1}: carriage return`);
    for (const ch of line) {
      if (ch === ' ' || !INVISIBLE.test(ch)) continue;
      if (ch === ' ') { nbsp++; continue; }
      problems.push(`${rel}:${i + 1}: raw U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
    }
  });
  if (nbsp > (ALLOWED_NBSP[rel] ?? 0)) problems.push(`${rel}: ${nbsp} raw U+00A0 (at most ${ALLOWED_NBSP[rel] ?? 0} allowed)`);
  return problems;
}

test('function sources hold no carriage return and no invisible space character', () => {
  const files = walk(FUNCTIONS).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length >= 3, 'the function folders are found');
  const all = files.flatMap((f) => findProblems(relative(ROOT, f).split(sep).join('/'), readFileSync(f, 'utf8')));
  assert.deepEqual(all, []);
});
test('the checker itself: a third raw non-breaking space, a zero-width space, a BOM and a CR are caught', () => {
  const h = 'supabase/functions/estimate-pdf/handler.ts';
  assert.equal(findProblems(h, 'a b c').length, 0);
  assert.equal(findProblems(h, 'a b c ').length, 1);
  assert.equal(findProblems('supabase/functions/x/index.ts', 'a b').length, 1);
  assert.equal(findProblems(h, 'a​b').length, 1);
  assert.equal(findProblems(h, '﻿a').length, 1);
  assert.equal(findProblems(h, 'a\r\nb').length, 1);
  assert.equal(findProblems(h, 'caf— dash ok').length, 0);
});

/* ---- every function folder: handler.ts runs under Node and Deno unchanged, never switches certificate checking off, never reaches the network by itself ---- */
const FOLDERS = readdirSync(FUNCTIONS).filter((n) => statSync(join(FUNCTIONS, n)).isDirectory());
const read = (n, f) => readFileSync(join(FUNCTIONS, n, f), 'utf8');
// Every function is split into index.ts and handler.ts.
const SPLIT = FOLDERS;
// A file a handler.ts imports from its own folder, with the import line. It is held to the handler's own rules.
const BESIDE = { 'lettering-order': { file: 'payments.ts', line: "import { payments, payComments, paidOf, shipLines, usd, fileLook, finalPrice } from './payments.ts';" } };
const filesOf = (n) => ['handler.ts', 'index.ts', ...(BESIDE[n] ? [BESIDE[n].file] : [])];
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
const TLS = ['ignoreCertificate', 'rejectUnauthorized', 'NODE_TLS_REJECT_UNAUTHORIZED', 'createHttpClient', 'caCerts', 'unsafely-ignore'];

// What index.ts imports besides ./handler.ts, for the folders whose handler is handed more than one module.
const ALSO = { 'lettering-file': ["import { readDesign } from './rules.ts';", "import { drawPiece, measurePiece } from './draw.mjs';"], 'lettering-order': ["import * as rules from './rules.ts';"] };

test('every function folder has handler.ts and index.ts, and index.ts imports only ./handler.ts and what is listed above', () => {
  assert.ok(['logo-import', 'estimate-pdf', 'create-checkout', 'stripe-webhook', 'send-results', 'send-feedback'].every((n) => SPLIT.includes(n)), FOLDERS.join());
  for (const n of SPLIT) {
    const imports = read(n, 'index.ts').split('\n').filter((l) => /^\s*import\s/.test(l));
    assert.deepEqual(imports.map((l) => l.trim()), ["import { handle } from './handler.ts';", ...(ALSO[n] ?? [])], n);
  }
});
test('no function source names a way to ignore certificate errors (handler.ts, index.ts and a file beside them, comments included)', () => {
  for (const n of FOLDERS) for (const f of filesOf(n)) for (const w of TLS) assert.ok(!read(n, f).includes(w), `${n}/${f} contains ${w}`);
});
test('no handler.ts, nor the file beside one, has an import, a require, eval, new Function, XMLHttpRequest, a WebSocket, a Deno-only API or a network call that is not the injected fetch', () => {
  for (const n of SPLIT) for (const f of ['handler.ts', ...(BESIDE[n] ? [BESIDE[n].file] : [])]) {
    let code = strip(read(n, f));
    // the one import each may have: the handler's of the file beside it, and that file's of the handler's types
    const allowed = BESIDE[n] ? (f === 'handler.ts' ? BESIDE[n].line : "import type { Deps } from './handler.ts';") : null;
    if (allowed) {
      assert.equal(code.split(allowed).length, 2, `${n}/${f}: ${allowed}`);
      code = code.replace(allowed, '');
    }
    assert.ok(!/^\s*import[\s{*]/m.test(code), `${n}/${f}: no other import statement`);
    for (const [re, what] of [[/\brequire\s*\(/, 'require('], [/\beval\s*\(/, 'eval('], [/\bnew\s+Function\b/, 'new Function'], [/\bXMLHttpRequest\b/, 'XMLHttpRequest'], [/\bWebSocket\b/, 'WebSocket'], [/\bDeno\b/, 'Deno'], [/\bprocess\.env\b/, 'process.env'], [/\bimport\s*\(/, 'dynamic import'], [/(^|[^.\w$])fetch\s*\(/, 'a bare fetch( call (only the injected d.fetch)']])
      assert.ok(!re.test(code), `${n}/${f} contains ${what}`);
  }
});
test('logo-import: no bypass or test hook in handler.ts or index.ts (no host rewriting, no environment switch, no insecure option), and the default Deps are the real fetch and DNS only', () => {
  for (const f of ['handler.ts', 'index.ts']) {
    const code = strip(read('logo-import', f));
    for (const re of [/\b(TEST_?MODE|IS_?TEST|FOR_?TESTS?|NODE_ENV)\b/i, /\bBYPASS\b/i, /\bINSECURE\b/i, /\bSKIP_?CHECK/i, /\bALLOW_(LOCAL|PRIVATE|HTTP)/i, /\bDeno\.env\.get\(\s*['"](?!SUPABASE_URL|SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY)/, /\bhttp:\/\//])
      assert.ok(!re.test(code), `logo-import/${f} matches ${re}`);
  }
  const index = strip(read('logo-import', 'index.ts'));
  assert.match(index, /Deno\.resolveDns\(host, type,/);
  assert.match(index, /e instanceof Deno\.errors\.NotFound\) return \[\]/, 'only a NotFound answer is an empty list');
  assert.match(index, /await Promise\.all\(\[one\('A'\), one\('AAAA'\)\]\)/, 'both A and AAAA are looked up, and either failing fails the whole lookup');
  assert.match(index, /\n    fetch,\n    resolveHost,\n/, 'the real fetch and the DNS function above, nothing else');
});

// Function source lives under supabase/functions only.
test('no TypeScript file sits at the repo root or under testing/', () => {
  const root = process.env.CHEMCALC_REPO || ROOT;
  const stray = readdirSync(root).filter((n) => n.endsWith('.ts')).concat(walk(join(root, 'testing')).filter((f) => f.endsWith('.ts')).map((f) => relative(root, f).split(sep).join('/')));
  assert.deepEqual(stray, []);
});
