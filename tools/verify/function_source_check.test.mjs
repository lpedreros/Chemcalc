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
// live as deployed 2026-12-06; write these as escapes at the next redeploy of this function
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
