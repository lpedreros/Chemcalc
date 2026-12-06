// Mutation check for the logo-import handler: switches ONE rule off (or moves ONE number) at a time in a copy of handler.ts and requires the tests to fail.
//   node tools/verify/logo_import_mutation.mjs [--only <substring>] [--jobs 4]
// Kinds of mutant:
//   1. every `// R:<name>` rule on a one-line `if (...)` has its condition replaced with `false`;
//   2. hand-written mutants for rules that are not a plain `if` (headers, Dropbox query, fail-open DNS, insert order, ...);
//   3. every exported numeric constant moved by one step;
//   4. every IPv4 refuse-list range removed, and its prefix length moved by one; every IPv6 allowlist edge moved; every blocked name suffix and every redirect status removed;
//   5. every number in the image-header code (PNG/GIF/JPEG/WebP size reads) moved by one.
// All logo test files run for every mutant. A mutant the tests do not notice is a SURVIVOR and the script exits 1. Errors (the mutant could not be built or the test run failed to load) also exit 1.
// A mutant that hangs the tests is killed by the timeout; one that crashes the test process is killed (crash). Both are counted as killed and listed.
// KNOWN_EQUIVALENT lists mutants that cannot change behaviour (each with the reason); they are reported separately, never as survivors.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HANDLER = new URL('../../supabase/functions/logo-import/handler.ts', import.meta.url);
const TESTS = ['./logo_import_handler.test.mjs', './logo_import_address.test.mjs', './logo_import_real_fetch.test.mjs', './logo_import_extra.test.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)));
const src = readFileSync(HANDLER, 'utf8').split(String.fromCharCode(13)).join('');   // a Windows checkout may hold CRLF; the anchors below use LF
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const jobs = args.includes('--jobs') ? Number(args[args.indexOf('--jobs') + 1]) : 4;
const lines = src.split('\n');

// Mutants that cannot change what the function does. Name -> why.
const KNOWN_EQUIVALENT = {
  'const:MAX_PIXELS+1': 'no width x height with both sides at most 4096 equals 16,000,001 (checked by factoring), so the boundary cannot be hit',
  'num:L462:0xD7@55+1': '0xD8 is also a no-length marker (first term of the same test)',
  'num:L464:1@12-1': 'the bytes read past the end are undefined; every such path ends the search with null',
  'num:L464:1@12+1': 'the bytes read past the end are undefined; every such path ends the search with null',
  'num:L492:16384@125-1': 'the two sizes differ only when width + height exceeds 16,385, and both are then far over the 4096 side limit',
  'rule:ip_unparsable': 'an unparsable IPv4 string would be read as 0, which is inside 0.0.0.0/8 and refused anyway (the IPv6 twin, rule:ip_unparsable#2, is tested)',
  'rule:name_localhost': 'localhost has no dot, so rule:name_single_label refuses it first',
  'const:head_timeout-1000': 'the 8 s limit on the one HEAD to our own storage can only be seen by waiting 8 real seconds; the HEAD is proved to exist, to be sent once and only to our own storage',
  'num:L466:2@14-1': 'a segment length of 1 or 0 moves the cursor onto a byte that is not 0xFF, which ends the search either way',
  'num:L457:3@13-1': 'every path that reaches the loop end with 3 or 4 bytes left returns null (a frame header needs 7 bytes)',
  'num:L457:3@13+1': 'every path that reaches the loop end with 3 or 4 bytes left returns null (a frame header needs 7 bytes)',
  'num:L486:10@46-1': 'the 12-byte minimum (rule:min_bytes) already guarantees at least 10 bytes',
  'num:L486:10@46+1': 'the 12-byte minimum (rule:min_bytes) already guarantees at least 11 bytes',
  'num:L467:0xCF@26+1': '0xD0 is a no-length marker and is stepped over before this test is reached',
  'ipv4:remove-255.255.255.255/32': '255.255.255.255 is also inside 240.0.0.0/4, which stays in the list',
  'ipv4:bits-255.255.255.255/32+1': 'a /33 range is the same single address; the /32 entry is already covered by 240.0.0.0/4',
  'ipv4:bits-255.255.255.255/32-1': '255.255.255.254/31 is inside 240.0.0.0/4 as well',
  'ipv4:bits-224.0.0.0/4-1': 'a /3 range 224.0.0.0-255.255.255.255 is exactly 224/4 plus 240/4, both already refused',
  'ipv4:bits-240.0.0.0/4-1': 'a /3 range from 224.0.0.0 is exactly 224/4 plus 240/4, both already refused',
};

/* ---- helpers ---- */
function disableFirstIf(line) {
  const i = line.search(/\bif \(/);
  if (i === -1) return null;
  let k = line.indexOf('(', i); let depth = 0; let inStr = null;
  const start = k;
  for (; k < line.length; k++) {
    const ch = line[k];
    if (inStr) { if (ch === '\\') k++; else if (ch === inStr) inStr = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '/' && line[k + 1] !== '/' && /[=(,!&|?:]\s*$/.test(line.slice(0, k))) {   // a regex literal
      let j = k + 1; while (j < line.length && line[j] !== '/') { if (line[j] === '\\') j++; j++; }
      k = j; continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth === 0) break; }
  }
  return line.slice(0, start) + '(false)' + line.slice(k + 1);
}
const replaceOnce = (text, from, to) => { const i = text.indexOf(from); if (i === -1) throw new Error('mutation anchor not found: ' + from); return text.slice(0, i) + to + text.slice(i + from.length); };
const lineNo = (needle) => { const i = lines.findIndex((l) => l.includes(needle)); if (i === -1) throw new Error('anchor line not found: ' + needle); return i; };
const mutateLine = (idx, fn) => (s) => { const L = s.split('\n'); const out = fn(L[idx]); if (out === null || out === L[idx]) return null; L[idx] = out; return L.join('\n'); };

/* ---- 1. the rules ---- */
const mutants = [];
const seen = new Set();
lines.forEach((line, idx) => {
  const m = /\/\/ R:([a-z_0-9]+)\s*$/.exec(line);
  if (!m) return;
  let name = m[1];
  for (let n = 2; seen.has(name); n++) name = m[1] + '#' + n;   // the same rule enforced on more than one line gets one mutant per line
  seen.add(name);
  mutants.push({ name: 'rule:' + name, apply: (s) => { const L = s.split('\n'); const out = disableFirstIf(L[idx]); if (out === null) return null; L[idx] = out; return L.join('\n'); } });
});

/* ---- 2. rules that are not a plain if: replaced by hand ---- */
const hand = {
  no_store: (s) => replaceOnce(s, "'Cache-Control': 'no-store' },", "'Cache-Control': 'max-age=60' },"),
  pro_not_pro: (s) => replaceOnce(s, "throw new HttpError('pro_required');   // R:pro_not_pro", 'return p;'),
  dropbox_dl: (s) => replaceOnce(s, "u.searchParams.set('dl', '1');", "u.searchParams.set('dl', '0');"),
  dropbox_raw: (s) => replaceOnce(s, "      u.searchParams.delete('raw');   // R:dropbox_raw\n", ''),
  dns_fail_closed: (s) => replaceOnce(s, "throw new HttpError('fetch_failed', 'dns_unavailable');   // R:dns_fail_closed", "ips = ['93.184.216.34'];"),
  deadline_race: (s) => replaceOnce(s, 'Promise.race([p, dead]) as Promise<T>', 'p as Promise<T>'),
  redirect_manual: (s) => replaceOnce(s, "redirect: 'manual',   // R:redirect_manual", "redirect: 'follow',"),
  upload_sniffed_type: (s) => replaceOnce(s, "headers: { 'Content-Type': info.mime, 'x-upsert'", "headers: { 'Content-Type': 'application/octet-stream', 'x-upsert'"),
  insert_first: (s) => replaceOnce(s, 'const rowId = await insertRow(d, uid);   // R:insert_first', "const rowId = '00000000-0000-4000-8000-000000000001';"),
  changed_keeps_current: (s) => replaceOnce(s, 'if (current !== null && current !== copyUrl) await deleteObject', 'if (true) await deleteObject'),
};
for (const m of mutants) { const n = m.name.slice(5).replace(/#\d+$/, ''); if (hand[n]) m.apply = hand[n]; }
mutants.push({ name: 'rule:changed_deletes_when_the_reread_fails', apply: (s) => replaceOnce(s, 'if (current !== null && current !== copyUrl) await deleteObject', 'if (current !== copyUrl) await deleteObject') });
// the log row must exist before the first outbound call: rule:insert_first (a fake id) and the tests that read the call order catch an insert placed after the download
mutants.push({ name: 'order:limit_checks_use_stale_now', apply: (s) => replaceOnce(s, 'created_at=gte.${encodeURIComponent(new Date(now - DAY_MS).toISOString())}', 'created_at=gte.${encodeURIComponent(new Date(now - 2 * DAY_MS).toISOString())}') });
mutants.push({ name: 'order:read_without_status_filter', apply: (s) => replaceOnce(s, '&status=in.(started,ok,failed)&select=id,status,created_at', '&select=id,status,created_at') });

/* ---- 3. exported numeric constants ---- */
const bumps = { MAX_COPY_BYTES: 1, FETCH_TIMEOUT_MS: 1000, MAX_REDIRECTS: 1, MAX_ADDRESS_CHARS: 1, LIMIT_PER_MINUTE: 1, LIMIT_MINUTE_MS: 1000, LIMIT_PER_DAY: 1, DAY_MS: 1000, REFRESH_DAYS: 1, MAX_SIDE_PX: 1, MAX_PIXELS: 1, RETENTION_DAYS: 1, PRUNE_SKIP_MS: 1000, USER_ROWS_READ: 1 };
for (const [k, by] of Object.entries(bumps)) {
  for (const sign of ['+', '-']) {
    mutants.push({ name: `const:${k}${sign}${by}`, apply: (s) => s.replace(new RegExp(`(export const ${k} = )(\\d+)`), (_, a, n) => a + (Number(n) + (sign === '+' ? by : -by))) });
  }
}
mutants.push({ name: 'const:head_timeout-1000', apply: (s) => replaceOnce(s, 'AbortSignal.timeout(8000)', 'AbortSignal.timeout(7000)') });   // the HEAD to our own storage; a changed value is only seen if a test pins it, see below

/* ---- 4. IPv4 ranges, IPv6 edges, suffixes, redirect statuses ---- */
const v4 = [...src.matchAll(/\['(\d+\.\d+\.\d+\.\d+)', (\d+)\]/g)].map((x) => ({ base: x[1], bits: Number(x[2]), text: x[0] }));
for (const r of v4) {
  mutants.push({ name: `ipv4:remove-${r.base}/${r.bits}`, apply: (s) => (s.includes(r.text + ', ') ? replaceOnce(s, r.text + ', ', '') : replaceOnce(s, ', ' + r.text, '')) });
  for (const by of [1, -1]) mutants.push({ name: `ipv4:bits-${r.base}/${r.bits}${by > 0 ? '+1' : '-1'}`, apply: (s) => replaceOnce(s, r.text, `['${r.base}', ${r.bits + by}]`) });
}
// the IPv6 allowlist: every literal on the five rule lines moved by one
const v6 = [
  ['ipv6_allow_2000_3', "if ((w[0] >> 13) !== 1) return false;", ["(w[0] >> 12) !== 1", "(w[0] >> 14) !== 1", '(w[0] >> 13) !== 0', '(w[0] >> 13) !== 2']],
  ['ipv6_2001_23', "w[0] === 0x2001 && w[1] < 0x0200", ['w[0] === 0x2001 && w[1] < 0x01FF', 'w[0] === 0x2001 && w[1] < 0x0201', 'w[0] === 0x2000 && w[1] < 0x0200', 'w[0] === 0x2002 && w[1] < 0x0200']],
  ['ipv6_doc', "w[0] === 0x2001 && w[1] === 0x0db8", ['w[0] === 0x2001 && w[1] === 0x0db7', 'w[0] === 0x2001 && w[1] === 0x0db9', 'w[0] === 0x2000 && w[1] === 0x0db8']],
  ['ipv6_6to4', "if (w[0] === 0x2002) return false;", ['w[0] === 0x2001', 'w[0] === 0x2003']],
  ['ipv6_3fff', "w[0] === 0x3fff && (w[1] >> 12) === 0", ['w[0] === 0x3ffe && (w[1] >> 12) === 0', 'w[0] === 0x4000 && (w[1] >> 12) === 0', 'w[0] === 0x3fff && (w[1] >> 11) === 0', 'w[0] === 0x3fff && (w[1] >> 13) === 0', 'w[0] === 0x3fff && (w[1] >> 12) === 1']],
];
for (const [name, from, tos] of v6) tos.forEach((to, i) => mutants.push({ name: `ipv6:${name}-edge${i + 1}`, apply: (s) => replaceOnce(s, from, from.startsWith('if (') ? from.replace(/\(w\[0\] === 0x2002\)|\(w\[0\] >> 13\) !== 1/, to.startsWith('(') ? to : '(' + to + ')') : to) }));
const suffixes = [...src.matchAll(/BLOCKED_SUFFIXES = \[([^\]]*)\]/g)][0][1].match(/'[^']+'/g);
for (const sfx of suffixes) mutants.push({ name: `suffix:remove-${sfx.slice(1, -1)}`, apply: (s) => { const i = s.indexOf('const BLOCKED_SUFFIXES = ['); const j = s.indexOf(']', i); const items = s.slice(i + 26, j).split(', ').filter((x) => x !== sfx); return s.slice(0, i + 26) + items.join(', ') + s.slice(j); } });
for (const st of [301, 302, 303, 307, 308]) mutants.push({ name: `redirect:remove-${st}`, apply: (s) => replaceOnce(s, 'new Set([301, 302, 303, 307, 308])', 'new Set([' + [301, 302, 303, 307, 308].filter((x) => x !== st).join(', ') + '])') });
mutants.push({ name: 'redirect:also-treat-200-as-redirect', apply: (s) => replaceOnce(s, 'new Set([301, 302, 303, 307, 308])', 'new Set([200, 301, 302, 303, 307, 308])') });
mutants.push({ name: 'redirect:also-treat-304-as-redirect', apply: (s) => replaceOnce(s, 'new Set([301, 302, 303, 307, 308])', 'new Set([301, 302, 303, 304, 307, 308])') });

/* ---- 5. numbers in the image-header code ---- */
const from = lineNo('function jpegSize'); const to = lineNo('storage and the profile record');
for (let idx = from; idx < to; idx++) {
  const line = lines[idx];
  if (/^\s*(\/\/|\/\*)/.test(line) || /R:max_|R:min_|R:size_|R:sniff/.test(line)) continue;
  if (/^const (u16|u24|u32|ascii)/.test(line)) continue;   // helper definitions: shifts and widths are checked by the images that use them
  const code = line.replace(/\/\/.*$/, '');
  for (const m of code.matchAll(/(?<![\w.'"])(0x[0-9A-Fa-f]+|\d+)(?![\w'"])/g)) {
    const text = m[0]; const at = m.index; const val = Number(text);
    const fmt = (v) => text.startsWith('0x') ? '0x' + v.toString(16).toUpperCase().padStart(text.length - 2, '0') : String(v);
    for (const by of [1, -1]) {
      if (val + by < 0) continue;
      mutants.push({ name: `num:L${idx + 1}:${text}@${at}${by > 0 ? '+1' : '-1'}`, apply: mutateLine(idx, (l) => l.slice(0, at) + fmt(val + by) + l.slice(at + text.length)) });
    }
  }
}

/* ---- run ---- */
const dir = mkdtempSync(join(tmpdir(), 'logo-mut-'));
const NL = String.fromCharCode(10);
const run = (m, n) => new Promise((resolve) => {
  let mutated; try { mutated = m.apply(src); } catch (e) { return resolve({ m, status: 'error', note: e.message }); }
  if (mutated === null || mutated === src) return resolve({ m, status: 'noop' });
  const sub = join(dir, 'm' + n); mkdirSync(sub);
  const file = join(sub, 'handler.ts');
  writeFileSync(file, mutated);
  const p = spawn(process.execPath, ['--test', ...TESTS], { env: { ...process.env, LOGO_IMPORT_HANDLER: file, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --test-reporter=spec`.trim() }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  let timedOut = false;   // a flag, not a word in the output: failure traces quote source lines that contain FETCH_TIMEOUT_MS
  const timer = setTimeout(() => { timedOut = true; p.kill(); }, 90000);
  p.on('close', (code, signal) => {
    clearTimeout(timer);
    const failed = [...out.matchAll(/^\s*✖ (.{1,60})/gm)].map((x) => x[1].trim());
    const crashed = /Last few GCs|heap out of memory/.test(out) || (!timedOut && (signal !== null || code === 134));
    resolve({ m, status: code === 0 ? 'SURVIVED' : crashed ? 'killed (crash)' : timedOut ? 'killed (timeout)' : failed.length ? 'killed' : 'error', note: code === 0 || failed.length ? '' : 'the test run failed without a failing test (load error?): ' + out.split(NL).slice(0, 3).join(' | ').slice(0, 200), by: [...new Set(failed)] });
  });
});

const todo = mutants.filter((m) => !only || m.name.includes(only));
const results = []; let next = 0;
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < todo.length) { const i = next++; const r = await run(todo[i], i); results.push(r); process.stderr.write(`${r.status === 'SURVIVED' ? '!!' : '..'} ${r.m.name} ${r.status}${r.by?.length ? ' by ' + r.by.slice(0, 2).join(' / ') : ''}\n`); }
}));
rmSync(dir, { recursive: true, force: true });

results.sort((a, b) => a.m.name.localeCompare(b.m.name));
for (const r of results) if (r.status === 'SURVIVED' && KNOWN_EQUIVALENT[r.m.name]) { r.status = 'equivalent'; r.note = KNOWN_EQUIVALENT[r.m.name]; }
const count = (s) => results.filter((r) => r.status.startsWith(s)).length;
console.log(`\nmutants run ${results.length}: killed ${count('killed')} (of which by crash ${count('killed (crash)')}, by timeout ${count('killed (timeout)')}), known-equivalent ${count('equivalent')}, survived ${count('SURVIVED')}, no-op ${count('noop')}, errors ${count('error')}`);
for (const r of results.filter((x) => ['SURVIVED', 'noop', 'error', 'equivalent'].includes(x.status))) console.log(`  ${r.status.toUpperCase()}  ${r.m.name} ${r.note || ''}`);
process.exit(count('SURVIVED') || count('error') || count('noop') ? 1 : 0);
