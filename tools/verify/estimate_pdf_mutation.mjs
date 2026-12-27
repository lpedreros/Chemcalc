// Mutation check for the estimate-pdf handler: switches ONE rule off at a time in a copy of handler.ts and requires the test file to fail.
//   node tools/verify/estimate_pdf_mutation.mjs [--only <substring>] [--jobs 4]
// Three kinds of mutant:
//   1. every `// R:<name>` rule (a one-line `if (...)` refusal) has its condition replaced with `false`;
//   2. hand-written mutants for rules that are not a plain `if` (UTF-8 fatal, Retry-After clamp, insert-first order, ...);
//   3. every numeric limit moved by one step, and every entry of the leak and non-print lists removed in turn.
// Both test files run for every mutant (the main file and the regression file). A mutant that the tests do not notice is a SURVIVOR and the script exits 1.
// A mutant that hangs the tests is killed by the timeout, and one that crashes the test process (a signal, exit code 134, "Last few GCs", "heap out of memory") is killed (crash); both are counted as killed and listed.
import { workDir, removeTree } from './checks_dir.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// full_run.py picks this suite when this script or one of these files changes: the code it breaks and the tests it relies on.
export const PICKED_BY = [
  'supabase/functions/estimate-pdf/handler.ts',
  'tools/verify/checks_dir.mjs',
  'tools/verify/estimate_pdf_fakes.mjs',
  'tools/verify/estimate_pdf_handler.test.mjs',
  'tools/verify/estimate_pdf_regression.test.mjs',
];

const HANDLER = new URL('../../supabase/functions/estimate-pdf/handler.ts', import.meta.url);
const TESTS = ['./estimate_pdf_handler.test.mjs', './estimate_pdf_regression.test.mjs'].map((f) => fileURLToPath(new URL(f, import.meta.url)));
const src = readFileSync(HANDLER, 'utf8').split(String.fromCharCode(13)).join('');
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const jobs = args.includes('--jobs') ? Number(args[args.indexOf('--jobs') + 1]) : 4;
const lines = src.split('\n');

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

/* ---- the mutants ---- */
const mutants = [];
const seen = new Set();
lines.forEach((line, idx) => {
  const m = /\/\/ R:([a-z_0-9]+)\s*$/.exec(line);
  if (!m) return;
  let name = m[1];
  for (let n = 2; seen.has(name); n++) name = m[1] + '#' + n;   // the same rule enforced on more than one line gets one mutant per line
  seen.add(name);
  mutants.push({ name: 'rule:' + name, special: false, apply: (s) => { const L = s.split('\n'); const out = disableFirstIf(L[idx]); if (out === null) return null; L[idx] = out; return L.join('\n'); } });
});
// the rules that are not a plain if: replaced by hand
const hand = {
  utf8_fatal: (s) => replaceOnce(s, "{ fatal: true }", "{ fatal: false }"),
  pro_not_pro: (s) => replaceOnce(s, "throw new HttpError('pro_required');", 'return;'),
  bang_other: (s) => replaceOnce(s, "fail('unsafe_html', 'bang');", ';'),
  prune_call: (s) => replaceOnce(s, "if (ctx.logged) await pruneLog(d);", ';'),
  insert_first: (s) => replaceOnce(s, "const rowId = await insertRow(d, uid, view);", "const rowId = '00000000-0000-4000-8000-000000000001';"),
  global_null_ms: (s) => replaceOnce(s, "typeof r.ms === 'number' ? r.ms : UNKNOWN_RENDER_MS", "typeof r.ms === 'number' ? r.ms : 0"),
  retry_after_clamp: (s) => replaceOnce(s, 'Math.min(Math.max(ra, 1), CF_RETRY_MAX_S)', 'ra'),
};
for (const m of mutants) { const n = m.name.slice(5); if (hand[n]) { m.apply = hand[n]; m.special = true; } }
mutants.push({ name: 'order:insert_after_the_counts', special: true, apply: (s) => replaceOnce(replaceOnce(s, "const rowId = await insertRow(d, uid, view);", "let rowId = '';"), '  return { rowId };\n}', "  rowId = await insertRow(d, uid, view);\n  return { rowId };\n}") });
mutants.push({ name: 'order:global_check_skipped_for_started', special: true, apply: (s) => replaceOnce(s, "&status=in.(started,ok,failed)&select=ms", "&status=in.(ok,failed)&select=ms") });
mutants.push({ name: 'order:user_read_without_status_filter', special: true, apply: (s) => replaceOnce(s, "&status=in.(started,ok,failed)&select=id", "&select=id") });
mutants.push({ name: 'memo:css_url_scan_restarts_every_time', special: true, apply: (s) => replaceOnce(s, "if (i + 4 > urlCleanEnd) {", "if (true) {") });
mutants.push({ name: 'code:limit_day_reported_as_limit', special: true, apply: (s) => replaceOnce(s, "throw new HttpError('limit_day', undefined, 'per_day')", "throw new HttpError('limit', undefined, 'per_day')") });
mutants.push({ name: 'code:limit_day_message_is_the_minute_one', special: true, apply: (s) => replaceOnce(s, "'You have reached the limit of 10 PDFs for Trello today.'", "'Too many PDFs just now. Wait a minute and try again.'") });
mutants.push({ name: 'prune:flag_never_set', special: true, apply: (s) => replaceOnce(s, "ctx.logged = true;", "ctx.logged = false;") });
mutants.push({ name: 'prune:wrong_cutoff', special: true, apply: (s) => replaceOnce(s, "(d.now ?? Date.now)() - RETENTION_DAYS * DAY_MS", "(d.now ?? Date.now)() - RETENTION_DAYS * DAY_MS + 1") });

// numeric limits, each moved by one step
const bumps = { MAX_BODY_BYTES: 1, MAX_HTML_CHARS: 1, MAX_DATA_URI_CHARS: 1, MAX_DEPTH: 1, MAX_ELEMENTS: 1, MAX_PDF_BYTES: 1, MAX_PDF_PAGES: 1, LIMIT_PER_MINUTE: 1, LIMIT_MINUTE_MS: 1000, LIMIT_PER_DAY: 1, GLOBAL_BUDGET_MS: 1, GLOBAL_ROWS_CAP: 1, UNKNOWN_RENDER_MS: 1, STARTED_FRESH_MS: 1000, RETENTION_DAYS: 1, CF_CALL_TIMEOUT_MS: 1000, CF_DEADLINE_MS: 1000, CF_MIN_REMAINING_MS: 1000, CF_MAX_RETRIES: 1, CF_RETRY_DEFAULT_S: 1, CF_RETRY_MAX_S: 1, CF_NAV_TIMEOUT_MS: 1000 };
for (const [k, by] of Object.entries(bumps)) {
  mutants.push({ name: `const:${k}+${by}`, special: true, apply: (s) => s.replace(new RegExp(`(export const ${k} = )(\\d+)`), (_, a, n) => a + (Number(n) + by)) });
  mutants.push({ name: `const:${k}-${by}`, special: true, apply: (s) => s.replace(new RegExp(`(export const ${k} = )(\\d+)`), (_, a, n) => a + (Number(n) - by)) });
}
// every entry of the leak and non-print lists, removed on its own
for (const list of ['LEAK_CLASSES', 'LEAK_IDS', 'LEAK_PHRASES', 'NON_PRINT_CLASSES']) {
  const m = new RegExp(`export const ${list} = \\[([^\\]]*)\\]`).exec(src);
  const items = [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) => x[1]);
  for (const it of items) mutants.push({ name: `list:${list}-${it}`, special: true, apply: (s) => s.replace(new RegExp(`(export const ${list} = \\[[^\\]]*?)'${it.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}',?\\s*`), '$1') });
}
// the sanitizer's allowlists: a tag or attribute added that should not be there is caught by the same tests that probe the forbidden ones (checked by name)
// (`link` is not listed)
for (const bad of ['script', 'iframe', 'object', 'embed', 'form', 'button', 'base', 'noscript', 'template', 'video', 'audio', 'canvas', 'foreignobject', 'image', 'math', 'frame']) {
  mutants.push({ name: `allow:tag-${bad}`, special: true, apply: (s) => replaceOnce(s, "export const TAGS = new Set([\n", `export const TAGS = new Set([\n  '${bad}',\n`) });
}

/* ---- run ---- */
const dir = workDir('epdf-mut-');
const NL = String.fromCharCode(10);
const run = (m, n) => new Promise((resolve) => {
  let mutated; try { mutated = m.apply(src); } catch (e) { return resolve({ m, status: 'error', note: e.message }); }
  if (mutated === null || mutated === src) return resolve({ m, status: 'noop' });
  const sub = join(dir, 'm' + n); mkdirSync(sub);
  const file = join(sub, 'handler.ts');
  writeFileSync(file, mutated);
  const p = spawn(process.execPath, ['--test', ...TESTS], { env: { ...process.env, ESTIMATE_PDF_HANDLER: file, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --test-reporter=spec`.trim() }, stdio: ['ignore', 'pipe', 'pipe'] });   // spec reporter set here
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => { p.kill(); out += '\nTIMEOUT'; }, 60000);
  p.on('close', (code, signal) => {
    clearTimeout(timer);
    const failed = [...out.matchAll(/^✖ ([TF]\d+b?) /gm)].map((x) => x[1]);
    const crashed = /Last few GCs|heap out of memory/.test(out) || (!/TIMEOUT/.test(out) && (signal !== null || code === 134));
    resolve({ m, status: code === 0 ? 'SURVIVED' : crashed ? 'killed (crash)' : /TIMEOUT/.test(out) ? 'killed (timeout)' : failed.length ? 'killed' : 'error', note: code === 0 || failed.length ? '' : 'the test run failed without a failing test (load error?): ' + out.split(NL).slice(0, 3).join(' | ').slice(0, 200), by: [...new Set(failed)] });
  });
});

const todo = mutants.filter((m) => !only || m.name.includes(only));
const results = []; let next = 0;
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < todo.length) { const i = next++; const r = await run(todo[i], i); results.push(r); process.stderr.write(`${r.status === 'SURVIVED' ? '!!' : '..'} ${r.m.name} ${r.status}${r.by?.length ? ' by ' + r.by.slice(0, 4).join(',') : ''}\n`); }
}));
removeTree(dir);

results.sort((a, b) => a.m.name.localeCompare(b.m.name));
const count = (s) => results.filter((r) => r.status.startsWith(s)).length;
console.log(`\nmutants run ${results.length}: killed ${count('killed')} (of which by crash ${count('killed (crash)')}, by timeout ${count('killed (timeout)')}), survived ${count('SURVIVED')}, no-op ${count('noop')}, errors ${count('error')}`);
for (const r of results.filter((x) => ['SURVIVED', 'noop', 'error'].includes(x.status))) console.log(`  ${r.status.toUpperCase()}  ${r.m.name} ${r.note || ''}`);
process.exit(count('SURVIVED') || count('error') ? 1 : 0);
