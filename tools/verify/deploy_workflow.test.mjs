// .github/workflows/deploy.yml and the local action .github/actions/ftp-sync/action.yml, read as text.   node --test tools/verify/deploy_workflow.test.mjs
// DEPLOY_YML and ACTION_YML point it elsewhere.
// The FTP action matches `exclude` with multimatch (matchBase: a pattern with no slash matches that name at any depth; a
// later "!" pattern takes files back out).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const yml = readFileSync(process.env.DEPLOY_YML || new URL('../../.github/workflows/deploy.yml', import.meta.url), 'utf8').replace(/\r/g, '');
const action = readFileSync(process.env.ACTION_YML || new URL('../../.github/actions/ftp-sync/action.yml', import.meta.url), 'utf8').replace(/\r/g, '');
const excludes = action.slice(action.indexOf('exclude: |')).split('\n').slice(1).map((l) => l.trim()).filter((l, i, all) => l && all.slice(0, i + 1).every(Boolean));

test('the licence at the top of testing/ stays off the server, the vendor licence files go to it', () => {
  const all = excludes.indexOf('LICENSE'), back = excludes.indexOf('!vendor/**/LICENSE');
  assert.ok(all !== -1, 'LICENSE is excluded');
  assert.ok(back > all, 'vendor/**/LICENSE is taken back out, after the LICENSE line');
  for (const f of ['testing/LICENSE', 'testing/vendor/supabase-js/LICENSE', 'testing/vendor/qrcodejs@06c7a5e/LICENSE']) assert.ok(existsSync(new URL('../../' + f, import.meta.url)), f);
});
test('actions/checkout and actions/setup-python are on v7 (Node 24)', () => {
  const used = [...yml.matchAll(/uses:\s*actions\/(checkout|setup-python)@(\S+)/g)].map((m) => `${m[1]}@${m[2]}`);
  assert.deepEqual(used, ['checkout@v7', 'setup-python@v7', 'checkout@v7']);
});
test('every third-party action is pinned to a full commit SHA with its version in a comment', () => {
  const others = [...yml.matchAll(/uses:\s*(\S+)(.*)/g), ...action.matchAll(/uses:\s*(\S+)(.*)/g)].filter((m) => !m[1].startsWith('actions/') && !m[1].startsWith('./'));
  assert.equal(others.length, 2);
  for (const m of others) assert.ok(/@[0-9a-f]{40}$/.test(m[1]) && /^\s*#\s*v\d+\.\d+\.\d+/.test(m[2]), m[0]);
});
test('the staging upload runs through the one local action, up to three attempts, and only the third can fail the job', () => {
  const staging = yml.slice(yml.indexOf('  staging:'), yml.indexOf('  production:'));
  assert.equal([...staging.matchAll(/uses:\s*\.\/\.github\/actions\/ftp-sync\s*$/gm)].length, 3);
  assert.equal([...staging.matchAll(/continue-on-error: true/g)].length, 2);
  assert.equal([...staging.matchAll(/run: sleep 60/g)].length, 2);
  assert.ok(staging.includes("if: steps.ftp1.outcome == 'failure'") && staging.includes("if: steps.ftp2.outcome == 'failure'"));
  assert.ok(action.includes('rm -f ./testing/.ftp-deploy-sync-state.json'), 'the local sync-state file is removed before each upload');
  assert.ok(!/timeout:/.test(action), 'the FTP timeout stays at its default');
});
