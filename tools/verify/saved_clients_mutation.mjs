// Mutation check for the saved clients tables, the import and the estimator's matching code: changes ONE rule at a time in a copy
// and requires the rehearsal tests (PGlite) to fail.
//   node tools/verify/saved_clients_mutation.mjs [--only <substring>] [--jobs 8] [--browsers 4] [--every-test]
// The copy holds supabase/migrations/proposed/saved_clients, the replica of supabase/migrations/proposed/trello_vault (with its node_modules)
// and testing/clients.js. A mutant the tests do not notice is a SURVIVOR and the script exits 1; so does one that cannot be built.
// Not mutated: the WITH CHECK of the clients update policy. Postgres also applies the select policy to the new row, so dropping or loosening it changes nothing.
// Mutants run at the same time (--jobs), each worker in a copy of its own. A mutant is killed as soon as one test fails, and only the test files that load the
// mutated file run (SEES); --every-test runs every file for every mutant and prints which files failed.
import { workDir, removeTree } from './checks_dir.mjs';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// full_run.py picks this suite when this script or one of these files changes: the code it breaks and the tests it relies on.
export const PICKED_BY = [
  'supabase/migrations/proposed/saved_clients/**',
  'supabase/migrations/proposed/trello_vault/**',
  'testing/clients.js',
  'testing/estimate.js',
  'testing/materials_library.js',
  'tools/verify/batch_1212_check.py',
  'tools/verify/checks_dir.mjs',
  'tools/verify/retry_once.py',
  'tools/verify/save_in_place_check.py',
  'tools/verify/saved_clients_check.py',
];

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const jobs = process.argv.includes('--jobs') ? Number(process.argv[process.argv.indexOf('--jobs') + 1]) : Math.min(8, availableParallelism());
const everyTest = process.argv.includes('--every-test');
const SC = 'supabase/migrations/proposed/saved_clients';
const SCHEMA = `${SC}/20261218000000_saved_clients_schema.sql`;
const IMPORT = `${SC}/20261218000100_saved_clients_import.sql`;
const JS = 'testing/clients.js';
const CHECK = join(REPO, 'tools/verify/saved_clients_check.py');

const MUTANTS = [
  ['schema: a boat insert no longer requires the client to be the caller\'s', SCHEMA, `    (select auth.uid()) = user_id
    and exists (select 1 from public.clients c where c.id = client_id and c.user_id = (select auth.uid())));
create policy "Users can update their own client boats"`, `    (select auth.uid()) = user_id);
create policy "Users can update their own client boats"`],
  ['schema: a boat update no longer requires the client to be the caller\'s', SCHEMA, `  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.clients c where c.id = client_id and c.user_id = (select auth.uid())));
create policy "Users can delete their own client boats"`, `  with check ((select auth.uid()) = user_id);
create policy "Users can delete their own client boats"`],
  ['schema: anon keeps its privileges on clients', SCHEMA, 'revoke all on public.clients from public, anon, authenticated;', 'revoke all on public.clients from authenticated;'],
  ['schema: the email limit is gone', SCHEMA, ' and char_length(email) <= 254', ''],
  ['schema: the boat name limit is gone', SCHEMA, 'char_length(name) <= 200 and char_length(make)', 'char_length(make)'],
  ['schema: deleting a client no longer deletes its boats', SCHEMA, 'client_id  uuid not null references public.clients(id) on delete cascade', 'client_id  uuid not null references public.clients(id) on delete restrict'],
  ['schema: deleting a user no longer deletes their clients', SCHEMA, 'user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,\n  company', 'user_id    uuid not null default auth.uid() references auth.users(id) on delete restrict,\n  company'],
  ['schema: every user can read every client', SCHEMA, 'for select to authenticated using ((select auth.uid()) = user_id);\ncreate policy "Users can insert their own clients"', 'for select to authenticated using (true);\ncreate policy "Users can insert their own clients"'],
  ['schema: the updated_at trigger on clients is gone', SCHEMA, 'create trigger set_updated_at before update on public.clients\n  for each row execute procedure public.update_updated_at();', ''],
  ['schema: the user id has no default', SCHEMA, 'user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,\n  company', 'user_id    uuid not null references auth.users(id) on delete cascade,\n  company'],
  ['schema: authenticated keeps the privileges it gets by default', SCHEMA, 'revoke all on public.clients from public, anon, authenticated;', 'revoke all on public.clients from public, anon;'],
  ['schema: the post-flight does not look at what authenticated holds', SCHEMA, "has_table_privilege('authenticated', ('public.' || t)::regclass, 'truncate,references,trigger')", "false"],
  ['schema: the post-flight checks anon only for the four row privileges', SCHEMA, "'select,insert,update,delete,truncate,references,trigger'", "'select,insert,update,delete'"],
  ['import SQL: the preview flag no longer stops the import', IMPORT, '  if preview_only then', '  if false then'],
  ['import SQL: imported clients take the moment of import as their last-changed time', IMPORT, "now() + ord * interval '1 microsecond', coalesce(src_at, now())\n      from sc_c", "now() + ord * interval '1 microsecond', now()\n      from sc_c"],
  ['import SQL: imported boats take the moment of import as their last-changed time', IMPORT, "now() + ord * interval '1 microsecond', coalesce(src_at, now())\n      from sc_b", "now() + ord * interval '1 microsecond', now()\n      from sc_b"],
  ['import SQL: a boat takes the time of the first estimate it was seen in, not the newest', IMPORT, 'r.b_year, r.b_hin, r.src_at, true);', 'r.b_year, r.b_hin, null, true);'],
  ['import SQL: emails no longer decide', IMPORT, '    return ea = eb;', '    return true;'],
  ['import SQL: companies no longer decide', IMPORT, '    return ca = cb;', '    return true;'],
  ['import SQL: a company on one side only decides', IMPORT, "  if ca <> '' and cb <> '' then", "  if ca <> '' or cb <> '' then"],
  ['import SQL: phone digits are not compared', IMPORT, 'return fa = fb and la = lb and pa = pb;', 'return fa = fb and la = lb;'],
  ['import SQL: first names are not compared', IMPORT, 'return fa = fb and la = lb and pa = pb;', 'return la = lb and pa = pb;'],
  ['import SQL: clients sharing nothing match without all five fields equal', IMPORT, 'return ca = cb and ea = eb and fa = fb and la = lb and pa = pb;', 'return ca = cb and ea = eb and fa = fb and la = lb;'],
  ['import SQL: the oldest estimate wins', IMPORT, 'e.updated_at desc nulls last, e.id desc', 'e.updated_at asc nulls last, e.id asc'],
  ['import SQL: ties are broken the other way', IMPORT, 'e.updated_at desc nulls last, e.id desc', 'e.updated_at desc nulls last, e.id asc'],
  ['import SQL: boat HINs no longer decide', IMPORT, '    return ha = hb;', '    return true;'],
  ['import SQL: the boat name is not compared', IMPORT, 'return na = nb and ma = mb and da = db;', 'return ma = mb and da = db;'],
  ['import SQL: boat numbers no longer decide', IMPORT, '    return ua = ub;', '    return true;'],
  ['import SQL: boat numbers keep their dashes', IMPORT, "[ \\t\\n\\r\\f\\v-]', '', 'g') $f$;", "[ \\t\\n\\r\\f\\v]', '', 'g') $f$;"],
  ['import SQL: the year is not compared when no identifier is shared', IMPORT, 'and ua = ub and ya = yb and ha = hb;', 'and ua = ub and ha = hb;'],
  ['import SQL: an estimate with no client detail still makes a client', IMPORT, "    continue when r.company = '' and r.first_name = '' and r.last_name = '' and r.phone = '' and r.email = '';", ''],
  ['import SQL: a client with no boat detail still gets a boat', IMPORT, "    continue when r.b_name = '' and r.b_make = ''", "    continue when false and r.b_name = '' and r.b_make = ''"],
  ['import SQL: values are not cut to the column limits', IMPORT, "left(pg_temp.sc_trim(e.customer_first), 200) as first_name", "pg_temp.sc_trim(e.customer_first) as first_name"],
  ['import SQL: the existing clients are not read', IMPORT, 'from public.clients order by created_at, id;', 'from public.clients where false order by created_at, id;'],
  ['JS: emails no longer decide', JS, 'if (ea && eb) return ea === eb;', 'if (ea && eb) return true;'],
  ['JS: companies no longer decide', JS, 'if (ca && cb) return ca === cb;', 'if (ca && cb) return true;'],
  ['JS: a company on one side only decides', JS, 'if (ca && cb) return ca === cb;', 'if (ca || cb) return ca === cb;'],
  ['JS: phone digits are not compared', JS, 'return fa === fb && la === lb && pa === pb;', 'return fa === fb && la === lb;'],
  ['JS: clients sharing nothing match without all five fields equal', JS, 'return ca === cb && ea === eb && fa === fb && la === lb && pa === pb;', 'return ca === cb && ea === eb && fa === fb && la === lb;'],
  ['JS: names are compared with their case', JS, 'function scKey(v) { return scTrim(v).toLowerCase(); }', 'function scKey(v) { return scTrim(v); }'],
  ['JS: boat HINs no longer decide', JS, 'if (ha && hb) return ha === hb;', 'if (ha && hb) return true;'],
  ['JS: HINs and numbers keep their dashes', JS, ".toLowerCase().replace(/[ \\t\\n\\r\\f\\v-]/g, '')", ".toLowerCase().replace(/[ \\t\\n\\r\\f\\v]/g, '')"],
  ['JS: boat numbers no longer decide', JS, 'if (ua && ub) return ua === ub;', 'if (ua && ub) return true;'],
  ['JS: the year is not compared when no identifier is shared', JS, 'ua === ub && scKey(a.year) === scKey(b.year) && ha === hb;', 'ua === ub && ha === hb;'],
  ['JS: values are not cut to the limits', JS, 'function scClean(v, max) { return scTrim(v).slice(0, max); }', 'function scClean(v, max) { return scTrim(v); }'],
];

const TEST_FILES = ['schema.test.mjs', 'import.test.mjs'];
const SEES = { [SCHEMA]: TEST_FILES, [IMPORT]: ['import.test.mjs'], [JS]: ['import.test.mjs'] };   // the test files that load each mutated file

/* Mutants of the estimator's pages: each runs one scenario of saved_clients_check.py in a headless browser, on a copy of testing/ (CHEMCALC_SITE),
   and must fail it. [name, file, from, to, scenario] */
const BROWSER_MUTANTS = [
  ['browser: the estimate is never linked to the client its save used', JS, "\n    await scLinkEstimate(estimateId, form, client.id, boat ? boat.id : '');\n    if (gen", "\n    if (gen", 'scenario_estimate_links'],
  ['browser: the link write ignores a newer save of the estimate', JS, ".eq('estimate_data->>loggedAt', form.loggedAt)", '', 'scenario_estimate_links'],
  ['browser: stored ids are trusted on load', JS, '  if (_clientId && _clientsAvailable) {\n    var linked', '  if (false) {\n    var linked', 'scenario_estimate_links'],
  ['browser: a boat that cannot be saved leaves the estimate unlinked from its client', JS, "        await scLinkEstimate(estimateId, form, client.id, boat ? boat.id : '');\n        throw boatError;", '        throw boatError;', 'scenario_estimate_links'],
  ['browser: a failed boat update drops the linked boat from the stored estimate', JS, "        await scLinkEstimate(estimateId, form, client.id, boat ? boat.id : '');\n        throw boatError;", "        await scLinkEstimate(estimateId, form, client.id, '');\n        throw boatError;", 'scenario_boat_link'],
  ['browser: the deposit is not saved with the estimate', 'testing/estimate.js', "    depositRequired: document.getElementById('depositToggle').checked,\n", '', 'scenario_deposit'],
  ['browser: the deposit is not restored when an estimate is loaded', 'testing/estimate.js', "  setDepositControls(data.depositRequired, data.depositPct, data.depositCustomPct);\n", '', 'scenario_deposit'],
  ['browser: an estimate with no stored deposit keeps the previous screen\'s deposit', 'testing/estimate.js', "  if (toggle) toggle.checked = on === true;\n", "  if (toggle && on !== undefined) toggle.checked = on === true;\n", 'scenario_deposit'],
  ['browser: without the shared escape, client text is inserted as markup', JS, "  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');\n}\n/* A message under", "  return String(value == null ? '' : value);\n}\n/* A message under", 'scenario_missing_helpers'],
  ['browser: the arrow keys throw when the shared list helper is missing', JS, "if (typeof typeaheadKeydown === 'function') typeaheadKeydown(e, dropdown);", 'typeaheadKeydown(e, dropdown);', 'scenario_keyboard'],
  ['browser: the lists escape nothing', 'testing/materials_library.js', "return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');", 'return String(str);', 'scenario_hostile'],
  ['browser: New Estimate keeps the deposit', 'testing/estimate.js', "    setDepositControls(false, null, '');\n", '', 'scenario_estimate_links'],
];
const browsers = process.argv.includes('--browsers') ? Number(process.argv[process.argv.indexOf('--browsers') + 1]) : 4;

function runCheck(site, scenario) {
  return new Promise((resolve) => {
    const p = spawn('python', [CHECK, '--only', scenario], { env: { ...process.env, CHEMCALC_SITE: site, PYTHONIOENCODING: 'utf-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill(), 300000);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function runBrowserMutants() {
  const list = BROWSER_MUTANTS.filter(([name]) => !only || name.includes(only));
  const out = new Array(list.length);
  let at = 0;
  await Promise.all(Array.from({ length: Math.min(browsers, list.length) }, async () => {
    while (at < list.length) {
      const i = at++;
      const [name, file, from, to, scenario] = list[i];
      const dir = workDir('saved-clients-browser-mutation-');
      try {
        cpSync(join(REPO, 'testing'), join(dir, 'testing'), { recursive: true });
        const path = join(dir, file);
        const text = readFileSync(path, 'utf8');
        const parts = text.split(from);
        if (parts.length !== 2) { out[i] = { name, error: `${name} (the text to change occurs ${parts.length - 1} times)` }; continue; }
        writeFileSync(path, parts.join(to));
        const r = await runCheck(join(dir, 'testing'), scenario);
        const failed = /^FAIL /m.test(r.out);
        out[i] = r.code !== 0 && failed ? { name, killed: true, killedBy: [scenario] } : r.code === 0 ? { name, killed: false, killedBy: [] } : { name, error: `${name} (the browser run failed without a failing check)` };
      } finally { removeTree(dir); }
    }
  }));
  return out;
}

const workers = Array.from({ length: Math.max(1, Math.min(jobs, MUTANTS.length)) }, (_, i) => {
  const dir = workDir('saved-clients-mutation-');
  for (const rel of [`${SC}`, 'supabase/migrations/proposed/trello_vault']) cpSync(join(REPO, rel), join(dir, rel), { recursive: true });
  cpSync(join(REPO, JS), join(dir, JS));
  return dir;
});

/** One test file in a worker's copy; with stopAtFirst it is stopped at the first failing test. Resolves to { failed, out }. */
function runFile(dir, file, stopAtFirst) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--test-reporter=spec', join('test', file)], { cwd: join(dir, SC), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', stopped = false;
    const take = (d) => { out += d; if (stopAtFirst && !stopped && /^\s*✖/m.test(out)) { stopped = true; p.kill(); } };
    p.stdout.on('data', take); p.stderr.on('data', take);
    const timer = setTimeout(() => { stopped = true; p.kill(); }, 300000);
    p.on('close', (code) => { clearTimeout(timer); resolve({ failed: stopped || code !== 0, out }); });
  });
}

const base = await Promise.all(TEST_FILES.map((f) => runFile(workers[0], f, false)));
if (base.some((r) => r.failed)) {
  console.log('FAIL  the unmutated copy does not pass its own tests');
  console.log(base.map((r) => r.out).join('\n').split('\n').slice(-30).join('\n'));
  for (const w of workers) removeTree(w);
  process.exit(1);
}
console.log('PASS  the unmutated copy passes its tests');

const todo = MUTANTS.filter(([name]) => !only || name.includes(only));
const results = new Array(todo.length);
let next = 0;
const browserRun = runBrowserMutants();
await Promise.all(workers.map(async (dir) => {
  while (next < todo.length) {
    const i = next++;
    const [name, file, from, to] = todo[i];
    const path = join(dir, file);
    const text = readFileSync(path, 'utf8');
    const parts = text.split(from);
    if (parts.length !== 2) { results[i] = { name, error: `${name} (the text to change occurs ${parts.length - 1} times)` }; continue; }
    writeFileSync(path, parts.join(to));
    let killedBy = [];
    try {
      if (everyTest) killedBy = (await Promise.all(TEST_FILES.map(async (f) => [f, (await runFile(dir, f, false)).failed]))).filter(([, failed]) => failed).map(([f]) => f);
      else for (const f of SEES[file]) { if ((await runFile(dir, f, true)).failed) { killedBy = [f]; break; } }
    } finally { writeFileSync(path, text); }
    results[i] = { name, killed: killedBy.length > 0, killedBy };
  }
}));
for (const w of workers) removeTree(w);
const browserResults = await browserRun;

let killed = 0; const survivors = [], errors = [];
for (const r of results.concat(browserResults)) {
  if (r.error) { errors.push(r.error); console.log(`ERROR ${r.name}`); }
  else if (r.killed) { killed++; console.log(`PASS  killed: ${r.name}${everyTest ? '  [' + r.killedBy.join(', ') + ']' : ''}`); }
  else { survivors.push(r.name); console.log(`FAIL  SURVIVOR: ${r.name}`); }
}
console.log(`${killed} killed, ${survivors.length} survivors, ${errors.length} errors`);
process.exit(survivors.length || errors.length ? 1 : 0);
