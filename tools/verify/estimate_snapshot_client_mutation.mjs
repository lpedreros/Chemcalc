// Mutation check for the two Stage 3 fix lines in testing/trello.js: the chat rule in _snapCleanTree and the missing-popup return in _pdfAskView.
//   node tools/verify/estimate_snapshot_client_mutation.mjs        (needs the same environment as estimate_snapshot_browser_check.py)
// Each mutant is written to a temporary file, served as /trello.js by the browser harness (ESTIMATE_TRELLO_JS) and the fast `chat` mode must FAIL.
// The unmutated file must pass first. A mutant the tests do not notice is a SURVIVOR and the script exits 1. One DevTools browser at a time: mutants run in turn.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

function run(file) {
  const r = spawnSync('python', [CHECK, 'chat'], { env: { ...process.env, ESTIMATE_TRELLO_JS: file, ESTIMATE_CHAT_FIRST_ONLY: '1', PYTHONIOENCODING: 'utf-8' }, encoding: 'utf8', timeout: 540000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

const dir = mkdtempSync(join(tmpdir(), 'trello-mut-'));
let survivors = 0, errors = 0;
try {
  const base = join(dir, 'base.js'); writeFileSync(base, SRC);
  const b = run(base);
  console.log('unmutated: ' + (b.code === 0 ? 'passes' : 'FAILS (cannot judge mutants)') + ' | ' + (/(\d+) of (\d+) checks passed/.exec(b.out) || [])[0]);
  if (b.code !== 0) { console.log(b.out.slice(-1500)); process.exit(2); }
  for (const [name, apply] of mutants) {
    let text; try { text = apply(SRC); } catch (e) { console.log('ERROR  ' + name + ': ' + e.message); errors++; continue; }
    const f = join(dir, 'mut.js'); writeFileSync(f, text);
    const r = run(f);
    const failed = r.out.split('\n').filter((l) => /^FAIL/.test(l)).length;
    if (r.code !== 0) console.log('killed    ' + name + '  (' + ((/(\d+) of (\d+) checks passed/.exec(r.out) || [])[0] || 'exit ' + r.code) + ')');
    else { console.log('SURVIVOR  ' + name); survivors++; }
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${mutants.length} mutants, ${mutants.length - survivors - errors} killed, ${survivors} survivors, ${errors} errors`);
process.exit(survivors || errors ? 1 : 0);
