// `node tools/build_compare.mjs --check` must ignore line endings (a Windows checkout has CRLF) and nothing else.
//   node --test tools/verify/build_compare.test.mjs      BUILD_COMPARE_JS points it at another copy of the script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const lf = (s) => s.replace(/\r\n/g, '\n');
const SCRIPT = readFileSync(process.env.BUILD_COMPARE_JS || join(REPO, 'tools/build_compare.mjs'), 'utf8');
const JS = lf(readFileSync(join(REPO, 'testing/compare.js'), 'utf8'));
const HTML = lf(readFileSync(join(REPO, 'testing/compare.html'), 'utf8'));

function run(html, args = ['--check']) {
  const root = mkdtempSync(join(tmpdir(), 'cmp-'));
  try {
    mkdirSync(join(root, 'tools')); mkdirSync(join(root, 'testing'));
    writeFileSync(join(root, 'tools/build_compare.mjs'), SCRIPT);
    writeFileSync(join(root, 'testing/compare.js'), JS);
    writeFileSync(join(root, 'testing/compare.html'), html);
    const r = spawnSync(process.execPath, [join(root, 'tools/build_compare.mjs'), ...args], { encoding: 'utf8' });
    return { status: r.status, html: readFileSync(join(root, 'testing/compare.html'), 'utf8') };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const crlf = (s) => s.replace(/\n/g, '\r\n');
// a change inside the pre-rendered region, which is what --check exists to notice
const stale = (s) => { const i = s.indexOf('<!-- cmp-prerender:sections -->'); const j = s.indexOf('<h2', i); assert.ok(i > 0 && j > i); const k = s.indexOf('>', j) + 1; return s.slice(0, k) + 'Changed ' + s.slice(k); };

test('up to date with LF line endings', () => assert.equal(run(HTML).status, 0));
test('up to date with CRLF line endings', () => assert.equal(run(crlf(HTML)).status, 0));
test('a real difference is still reported, with either line ending', () => {
  assert.equal(run(stale(HTML)).status, 1);
  assert.equal(run(crlf(stale(HTML))).status, 1);
});
test('writing keeps the file\'s own line endings and only when the content differs', () => {
  assert.equal(run(crlf(HTML), []).html, crlf(HTML));
  assert.equal(run(crlf(stale(HTML)), []).html, crlf(HTML));
  assert.equal(run(stale(HTML), []).html, HTML);
});
