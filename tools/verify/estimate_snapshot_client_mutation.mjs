// Mutation check for two lines in testing/trello.js: the chat rule in _snapCleanTree and the missing-popup return in _pdfAskView.
//   node tools/verify/estimate_snapshot_client_mutation.mjs        (needs the same environment as estimate_snapshot_browser_check.py)
// Each mutant is written to a temporary file, served as /trello.js by the browser harness (ESTIMATE_TRELLO_JS) and the fast `chat` mode must FAIL.
// The unmutated file must pass first. A mutant the tests do not notice is a SURVIVOR and the script exits 1. Mutants run --jobs (6) at a time, each in a browser
// of its own on a DevTools port it claims.
import { workDir, removeTree } from './checks_dir.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// full_run.py picks this suite when this script or one of these files changes: the code it breaks and the tests it relies on.
export const PICKED_BY = [
  'testing/trello.js',
  'tools/verify/checks_dir.mjs',
  'tools/verify/estimate_snapshot_browser_check.py',
  'tools/verify/retry_once.py',
  'tools/verify/save_in_place_check.py',
];

const SRC = readFileSync(new URL('../../testing/trello.js', import.meta.url), 'utf8').split(String.fromCharCode(13)).join('');
const CHECK = fileURLToPath(new URL('./estimate_snapshot_browser_check.py', import.meta.url));
const once = (text, from, to) => { if (text.split(from).length !== 2) throw new Error('mutation anchor not found exactly once: ' + from); return text.replace(from, () => to); };
const CHAT = "if (id === 'chemcalc-chatbot') { remove(el); return; }";
const POPUP = 'if (!modal) return Promise.resolve(null);';

const mutants = [
  ['chat rule removed', (s) => once(s, CHAT, '')],
  ['chat rule only for the customer views', (s) => once(s, CHAT, "if (customer && id === 'chemcalc-chatbot') { remove(el); return; }")],
  ['chat rule only for the Internal Copy', (s) => once(s, CHAT, "if (!customer && id === 'chemcalc-chatbot') { remove(el); return; }")],
  ['chat rule matches a different id', (s) => once(s, CHAT, "if (id === 'chemcalc-chatbot-x') { remove(el); return; }")],
  ['chat rule keeps the node but empties it', (s) => once(s, CHAT, "if (id === 'chemcalc-chatbot') { while (el.firstChild) el.removeChild(el.firstChild); return; }")],
  ['missing popup attaches the current view', (s) => once(s, POPUP, 'if (!modal) return Promise.resolve(current);')],
];

const jobs = process.argv.includes('--jobs') ? Number(process.argv[process.argv.indexOf('--jobs') + 1]) : 6;

function run(file) {
  return new Promise((resolve) => {
    const p = spawn('python', [CHECK, 'chat'], { env: { ...process.env, ESTIMATE_TRELLO_JS: file, ESTIMATE_CHAT_FIRST_ONLY: '1', PYTHONIOENCODING: 'utf-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill(), 540000);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

const dir = workDir('trello-mut-');
let survivors = 0, errors = 0;
try {
  const base = join(dir, 'base.js'); writeFileSync(base, SRC);
  const b = await run(base);
  console.log('unmutated: ' + (b.code === 0 ? 'passes' : 'FAILS (cannot judge mutants)') + ' | ' + (/(\d+) of (\d+) checks passed/.exec(b.out) || [])[0]);
  if (b.code !== 0) { console.log(b.out.slice(-1500)); process.exit(2); }
  const done = new Array(mutants.length);
  let next = 0;
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (next < mutants.length) {
      const i = next++, [name, apply] = mutants[i];
      let text; try { text = apply(SRC); } catch (e) { done[i] = 'ERROR  ' + name + ': ' + e.message; errors++; continue; }
      const f = join(dir, 'mut' + i + '.js'); writeFileSync(f, text);
      const r = await run(f);
      if (r.code !== 0) done[i] = 'killed    ' + name + '  (' + ((/(\d+) of (\d+) checks passed/.exec(r.out) || [])[0] || 'exit ' + r.code) + ')';
      else { done[i] = 'SURVIVOR  ' + name; survivors++; }
    }
  }));
  for (const line of done) console.log(line);
} finally { removeTree(dir); }
console.log(`\n${mutants.length} mutants, ${mutants.length - survivors - errors} killed, ${survivors} survivors, ${errors} errors`);
process.exit(survivors || errors ? 1 : 0);
