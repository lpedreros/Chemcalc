// Mutation check for the browser side of the logo copy: ONE rule is changed at a time in a copy of estimate.js, trello.js or auth.js and a test must fail.
//   node tools/verify/estimate_logo_mutation.mjs [--only <substring>] [--jobs 4]
// Mutants in the logic (estimate.js, the catch-up in trello.js, auth.js) run estimate_logo_client.test.mjs (node, vm; fast, in parallel).
// Mutants in the shrink (trello.js _snapShrink / _snapLogo) run `estimate_snapshot_browser_check.py shrink` in a real headless browser, --browsers (4) at a time,
// each in a browser of its own on a DevTools port it claims
// pass --skip-browser to leave them out.
// A mutant no test notices is a SURVIVOR; a mutant that could not be built or whose run failed to load is an ERROR; either one exits 1.
import { workDir, removeTree } from './checks_dir.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// full_run.py picks this suite when this script or one of these files changes: the code it breaks and the tests it relies on.
export const PICKED_BY = [
  'supabase/functions/estimate-pdf/handler.ts',
  'testing/auth.js',
  'testing/estimate.js',
  'testing/trello.js',
  'tools/verify/checks_dir.mjs',
  'tools/verify/estimate_logo_client.test.mjs',
  'tools/verify/estimate_pdf_fakes.mjs',
  'tools/verify/estimate_snapshot_server_accept.test.mjs',
  'tools/verify/estimate_snapshot_browser_check.py',
  'tools/verify/retry_once.py',
  'tools/verify/save_in_place_check.py',
];

const T = (f) => fileURLToPath(new URL('../../testing/' + f, import.meta.url));
const V = (f) => fileURLToPath(new URL('./' + f, import.meta.url));
const read = (f) => readFileSync(T(f), 'utf8').split(String.fromCharCode(13)).join('');
const SRC = { 'estimate.js': read('estimate.js'), 'trello.js': read('trello.js'), 'auth.js': read('auth.js') };
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const jobs = args.includes('--jobs') ? Number(args[args.indexOf('--jobs') + 1]) : 4;
const browsers = args.includes('--browsers') ? Number(args[args.indexOf('--browsers') + 1]) : 4;
const skipBrowser = args.includes('--skip-browser');

// Mutants that cannot change behaviour. Name -> why.
const KNOWN_EQUIVALENT = {
  'call:not_on_window': 'a top-level function declaration in a classic script is already a property of window; the line only says so out loud',
};
const M = [];   // { name, file, from, to, browser? }
const m = (name, file, from, to, browser = false) => M.push({ name, file, from, to, browser });

/* ---- estimate.js: what to draw, who needs a copy, the one request per address, the answers ---- */
m('draw:source_check_removed', 'estimate.js', "(profile.biz_logo_copy_url && profile.biz_logo_copy_source === profile.biz_logo_url) ?", "(profile.biz_logo_copy_url) ?");
m('draw:no_fallback_to_pasted', 'estimate.js', ": (profile.biz_logo_url || ''),", ": '',");
m('draw:header_ignores_the_copy', 'estimate.js', 'if (co.logoSrc || co.logoUrl) logoEl.src = co.logoSrc || co.logoUrl;', 'if (co.logoUrl) logoEl.src = co.logoUrl;');
m('draw:form_gets_the_copy', 'estimate.js', "logoUrl: profile.biz_logo_url || '',   // what the user pasted", "logoUrl: (profile.biz_logo_copy_url || profile.biz_logo_url || ''),   // what the user pasted");
m('need:pro_skip_removed', 'estimate.js', "if (!pro || !profile) return 'none';", "if (!profile) return 'none';");
m('need:clear_branch_removed', 'estimate.js', "if (raw.trim() === '') return hasCopy ? 'clear' : 'none';", "if (raw.trim() === '') return 'none';");
m('need:empty_means_make', 'estimate.js', "if (raw.trim() === '') return hasCopy ? 'clear' : 'none';", "if (raw.trim() === '') return 'make';");
m('need:usable_check_removed', 'estimate.js', "if (!logoAddressUsable(raw)) return 'none';", '');
m('need:refresh_days-1', 'estimate.js', 'var LOGO_COPY_REFRESH_DAYS = 30;', 'var LOGO_COPY_REFRESH_DAYS = 29;');
m('need:refresh_days+1', 'estimate.js', 'var LOGO_COPY_REFRESH_DAYS = 30;', 'var LOGO_COPY_REFRESH_DAYS = 31;');
m('need:boundary_inclusive', 'estimate.js', 'nowMs - at < LOGO_COPY_REFRESH_DAYS * 86400000', 'nowMs - at <= LOGO_COPY_REFRESH_DAYS * 86400000');
m('need:source_compared_trimmed', 'estimate.js', 'profile.biz_logo_copy_source === raw)', 'profile.biz_logo_copy_source === raw.trim())');
m('need:source_not_compared', 'estimate.js', 'if (hasCopy && profile.biz_logo_copy_source === raw) {', 'if (hasCopy) {');
m('usable:max_chars-1', 'estimate.js', 'var LOGO_ADDRESS_MAX_CHARS = 2000;', 'var LOGO_ADDRESS_MAX_CHARS = 1999;');
m('usable:max_chars+1', 'estimate.js', 'var LOGO_ADDRESS_MAX_CHARS = 2000;', 'var LOGO_ADDRESS_MAX_CHARS = 2001;');
m('usable:case_sensitive', 'estimate.js', '/^https:\\/\\//i.test(raw.trim())', '/^https:\\/\\//.test(raw.trim())');
m('usable:raw_length_trimmed', 'estimate.js', 'return raw.length <= LOGO_ADDRESS_MAX_CHARS', 'return raw.trim().length <= LOGO_ADDRESS_MAX_CHARS');
m('usable:http_allowed', 'estimate.js', '/^https:\\/\\//i.test(raw.trim());\n}', '/^https?:\\/\\//i.test(raw.trim());\n}');
m('call:save_timeout-1', 'estimate.js', 'logoImportCopy(25000)', 'logoImportCopy(24000)');
m('call:save_timeout+1', 'estimate.js', 'logoImportCopy(25000)', 'logoImportCopy(26000)');
m('call:same_address_shares_removed', 'estimate.js', 'if (_logoInflight && _logoInflight.address === address) return _logoInflight.promise;', '');
m('call:different_address_does_not_wait', 'estimate.js', 'var before = _logoInflight ? _logoInflight.promise : Promise.resolve();', 'var before = Promise.resolve();');
m('call:late_answer_applied', 'estimate.js', "if (out.source !== current) return changed;", '');
m('call:late_removal_applied', 'estimate.js', "if (current.trim() !== '') return changed;", '');
m('call:any_body_supplies_text', 'estimate.js', 'LOGO_ERROR_CODES.indexOf(detail.error) !== -1', 'true');
m('call:abort_after_answer_ignored', 'estimate.js', "  if (ctrl.signal.aborted) return { ok: false, reason: 'it took too long' };\n", '');
m('call:abort_reason_generic', 'estimate.js', "reason: ctrl.signal.aborted ? 'it took too long' : LOGO_GENERIC_REASON", 'reason: LOGO_GENERIC_REASON');
m('call:http_copy_address_trusted', 'estimate.js', "typeof out.copyUrl !== 'string' || !/^https:\\/\\//i.test(out.copyUrl) || typeof out.source !== 'string'", "typeof out.copyUrl !== 'string' || typeof out.source !== 'string'");
m('call:header_not_redrawn', 'estimate.js', '  populatePrintHeader();   // #printLogoImg now draws the copy\n', '');
m('call:profile_not_updated', 'estimate.js', 'live.biz_logo_copy_url = out.copyUrl; live.biz_logo_copy_source = out.source;', 'live.biz_logo_copy_source = out.source;');
m('call:removal_leaves_the_copy', 'estimate.js', 'live.biz_logo_copy_url = null; live.biz_logo_copy_source = null; live.biz_logo_copied_at = null;', 'live.biz_logo_copy_source = null;');
m('call:no_signed_in_check', 'estimate.js', "if (typeof _sb === 'undefined' || !_sb || !user) return Promise.resolve({ ok: false, reason: 'not signed in' });", '');
m('call:not_on_window', 'estimate.js', 'window.logoImportCopy = logoImportCopy;', '');
m('save:button_stays_disabled_after_the_copy', 'estimate.js', '  } finally {\n    if (saveBtn) saveBtn.disabled = false;\n  }', '  } finally {\n  }');
m('save:free_user_sees_https_sentence', 'estimate.js', 'if (live && isProNow && String(live.biz_logo_url', 'if (live && String(live.biz_logo_url');
m('save:no_profile_means_make', 'estimate.js', "var need = live ? logoCopyNeeded(live, Date.now()) : 'none';", "var need = live ? logoCopyNeeded(live, Date.now()) : 'make';");
m('save:clear_failure_sentence_is_the_copy_one', 'estimate.js', "else say('info', 'Saved. Your old logo copy could not be removed; Save again to retry.', 12000);", "else say('info', 'Saved. Your logo could not be copied (' + ((copied && copied.reason) || '') + '). Your logo may be left out of PDFs attached to Trello.', 12000);");
m('save:failure_sentence_without_reason', 'estimate.js', "'Saved. Your logo could not be copied (' + ((copied && copied.reason) || 'ChemCalc could not copy the logo right now') + ').", "'Saved. Your logo could not be copied.");
m('save:no_pending_message', 'estimate.js', "say('pending', need === 'make' ? 'Copying your logo...' : 'Removing your old logo copy...');", '');
m('save:status_timeout_short', 'estimate.js', "to be copied. Your logo may be left out of PDFs attached to Trello.', 12000);", "to be copied. Your logo may be left out of PDFs attached to Trello.', 5000);");

/* ---- trello.js: the catch-up ---- */
m('catchup:once_per_address_removed', 'trello.js', "&& !_logoCatchUpTried[logoKey]) {", "&& true) {");
m('catchup:marked_after_the_call', 'trello.js', "        _logoCatchUpTried[logoKey] = true;   // marked BEFORE the call\n        setStatus('Preparing your logo…');\n        await logoImportCopy(15000);", "        setStatus('Preparing your logo…');\n        await logoImportCopy(15000);\n        _logoCatchUpTried[logoKey] = true;");
m('catchup:make_only', 'trello.js', "(logoNeed === 'make' || logoNeed === 'clear')", "(logoNeed === 'make')");
m('catchup:timeout-1', 'trello.js', 'await logoImportCopy(15000);', 'await logoImportCopy(14000);');
m('catchup:timeout+1', 'trello.js', 'await logoImportCopy(15000);', 'await logoImportCopy(16000);');
m('catchup:never_runs', 'trello.js', "if ((logoNeed === 'make' || logoNeed === 'clear') &&", 'if (false &&');
m('catchup:failure_blocks_the_card', 'trello.js', "      console.warn('Logo copy before the PDF failed:', e);\n", "      throw e;\n");
m('catchup:result_failure_blocks', 'trello.js', '        await logoImportCopy(15000);', "        var logoResult = await logoImportCopy(15000); if (!logoResult.ok) return;");
m('catchup:keyed_by_nothing', 'trello.js', "var logoKey = String((logoProfile && logoProfile.biz_logo_url) || '');", "var logoKey = 'one';");
m('catchup:uses_browser_storage', 'trello.js', "_logoCatchUpTried[logoKey] = true;   // marked BEFORE the call", "_logoCatchUpTried[logoKey] = true; try { localStorage.setItem('x', '1'); } catch (e) {}");

/* ---- auth.js: the profile read ---- */
m('auth:no_42501_retry', 'auth.js', "(error.code === '42703' || error.code === '42501')", "(error.code === '42703')");
m('auth:retry_on_any_error', 'auth.js', "(error.code === '42703' || error.code === '42501')", 'true');
m('auth:no_42703_retry', 'auth.js', "(error.code === '42703' || error.code === '42501')", "(error.code === '42501')");
m('auth:retry_keeps_the_logo_columns', 'auth.js', "PROFILE_COLUMNS.replace(PROFILE_LOGO_COPY_COLUMNS, '')", 'PROFILE_COLUMNS');
m('auth:42501_also_drops_trello_connected', 'auth.js', "if (error.code === '42703') retryColumns", "if (true) retryColumns");
m('auth:columns_missing_from_the_first_read', 'auth.js', "'biz_logo_copy_url, biz_logo_copy_source, biz_logo_copied_at, ' +\n", '');

/* ---- trello.js: the shrink (real browser) ---- */
const B = true;
m('shrink:side_900-1', 'trello.js', 'var _SNAP_SHRINK_SIDES = [900, 600, 400];', 'var _SNAP_SHRINK_SIDES = [899, 600, 400];', B);
m('shrink:side_900+1', 'trello.js', 'var _SNAP_SHRINK_SIDES = [900, 600, 400];', 'var _SNAP_SHRINK_SIDES = [901, 600, 400];', B);
m('shrink:side_600-1', 'trello.js', 'var _SNAP_SHRINK_SIDES = [900, 600, 400];', 'var _SNAP_SHRINK_SIDES = [900, 599, 400];', B);
m('shrink:side_600+1', 'trello.js', 'var _SNAP_SHRINK_SIDES = [900, 600, 400];', 'var _SNAP_SHRINK_SIDES = [900, 601, 400];', B);
m('shrink:side_400-1', 'trello.js', 'var _SNAP_SHRINK_SIDES = [900, 600, 400];', 'var _SNAP_SHRINK_SIDES = [900, 600, 399];', B);
m('shrink:side_400+1', 'trello.js', 'var _SNAP_SHRINK_SIDES = [900, 600, 400];', 'var _SNAP_SHRINK_SIDES = [900, 600, 401];', B);
m('shrink:only_two_sizes', 'trello.js', 'for (var i = 0; i < _SNAP_SHRINK_SIDES.length; i++) {', 'for (var i = 0; i < 2; i++) {', B);
m('shrink:no_white_background', 'trello.js', "if (!keepPng) { cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h); }", '', B);
m('shrink:png_becomes_jpeg', 'trello.js', "var keepPng = kind === 'png';", 'var keepPng = false;', B);
m('shrink:everything_stays_png', 'trello.js', "var keepPng = kind === 'png';", 'var keepPng = true;', B);
m('shrink:enlarges_small_pictures', 'trello.js', 'var scale = Math.min(1, _SNAP_SHRINK_SIDES[i] / Math.max(bmp.width, bmp.height));', 'var scale = _SNAP_SHRINK_SIDES[i] / Math.max(bmp.width, bmp.height);', B);
m('shrink:jpeg_quality_0.5', 'trello.js', 'var _SNAP_SHRINK_JPEG_QUALITY = 0.85;', 'var _SNAP_SHRINK_JPEG_QUALITY = 0.5;', B);
m('shrink:jpeg_quality_1', 'trello.js', 'var _SNAP_SHRINK_JPEG_QUALITY = 0.85;', 'var _SNAP_SHRINK_JPEG_QUALITY = 1;', B);
m('shrink:fetched_logo_not_shrunk', 'trello.js', 'if (data.length > _SNAP_MAX_DATA_URI) return await _snapShrink(bytes, kind);', "if (data.length > _SNAP_MAX_DATA_URI) return { omit: 'the image is too large' };", B);
m('shrink:pasted_logo_not_shrunk', 'trello.js', 'return await _snapShrink(wholeBytes, kind0);', "return { omit: 'the image is too large' };", B);
m('shrink:over_cap_result_returned', 'trello.js', 'if (uri.length <= _SNAP_MAX_DATA_URI) return { src: uri };', 'return { src: uri };', B);
m('shrink:exception_escapes', 'trello.js', '  } catch (e) {\n    /* falls through to the existing sentence */\n  } finally {', '  } finally {', B);

/* ---- run ---- */
const dir = workDir('logo-ui-mut-');
const envFor = { 'estimate.js': 'LOGO_ESTIMATE_JS', 'trello.js': 'LOGO_TRELLO_JS', 'auth.js': 'LOGO_AUTH_JS' };
const mutate = (x) => { const s = SRC[x.file]; const i = s.indexOf(x.from); if (i === -1) throw new Error('anchor not found: ' + x.from.slice(0, 80)); if (s.indexOf(x.from, i + 1) !== -1 && !x.name.startsWith('call:save_timeout')) throw new Error('anchor is not unique: ' + x.from.slice(0, 80)); return s.slice(0, i) + x.to + s.slice(i + x.from.length); };
const mutateAll = (x) => { if (!x.name.startsWith('call:save_timeout')) return mutate(x); const s = SRC[x.file]; if (!s.includes(x.from)) throw new Error('anchor not found'); return s.split(x.from).join(x.to); };
const exec = (cmd, argv, env, timeoutMs) => new Promise((resolve) => {
  const p = spawn(cmd, argv, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; let timedOut = false;
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => { timedOut = true; p.kill(); }, timeoutMs);
  p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, timedOut }); });
});
async function run(x, n) {
  let text; try { text = mutateAll(x); } catch (e) { return { x, status: 'error', note: e.message }; }
  if (text === SRC[x.file]) return { x, status: 'noop' };
  const file = join(dir, 'm' + n + '_' + x.file); writeFileSync(file, text);
  if (!x.browser) {
    const r = await exec(process.execPath, ['--test', '--test-reporter=spec', V('estimate_logo_client.test.mjs')], { [envFor[x.file]]: file }, 90000);
    const failed = [...r.out.matchAll(/^\s*✖ (.{1,70})/gm)].map((y) => y[1].trim());
    if (r.timedOut) return { x, status: 'killed (timeout)', by: [] };
    return { x, status: r.code === 0 ? 'SURVIVED' : failed.length ? 'killed' : 'error', by: [...new Set(failed)], note: r.code !== 0 && !failed.length ? 'the test run failed without a failing test: ' + r.out.slice(0, 200) : '' };
  }
  const r = await exec('python', [V('estimate_snapshot_browser_check.py'), 'shrink'], { ESTIMATE_TRELLO_JS: file, PYTHONIOENCODING: 'utf-8' }, 600000);
  const fails = [...r.out.matchAll(/^FAIL\s+(.{1,80})/gm)].map((y) => y[1]);
  if (r.code === 0) return { x, status: 'SURVIVED' };
  return { x, status: fails.length ? 'killed' : 'error', by: fails.slice(0, 2), note: fails.length ? '' : 'the browser run failed without a failing check: ' + r.out.slice(-300) };
}

const todo = M.filter((x) => !only || x.name.includes(only));
const nodeTodo = todo.filter((x) => !x.browser), browserTodo = skipBrowser ? [] : todo.filter((x) => x.browser);
const results = []; let next = 0;
const log = (r) => process.stderr.write(`${r.status === 'SURVIVED' ? '!!' : '..'} ${r.x.name} ${r.status}${r.by?.length ? ' by ' + r.by.slice(0, 2).join(' / ') : ''}\n`);
let nextBrowser = 0;
await Promise.all([
  ...Array.from({ length: jobs }, async () => { while (next < nodeTodo.length) { const i = next++; const r = await run(nodeTodo[i], i); results.push(r); log(r); } }),
  ...Array.from({ length: browsers }, async () => { while (nextBrowser < browserTodo.length) { const i = nextBrowser++; const r = await run(browserTodo[i], 1000 + i); results.push(r); log(r); } }),
]);
removeTree(dir);

results.sort((a, b) => a.x.name.localeCompare(b.x.name));
for (const r of results) if (r.status === 'SURVIVED' && KNOWN_EQUIVALENT[r.x.name]) { r.status = 'equivalent'; r.note = KNOWN_EQUIVALENT[r.x.name]; }
const count = (s) => results.filter((r) => r.status.startsWith(s)).length;
console.log(`\nmutants run ${results.length} (node ${nodeTodo.length}, browser ${browserTodo.length}${skipBrowser ? ', browser mutants SKIPPED: ' + todo.filter((x) => x.browser).length : ''}): killed ${count('killed')}, known-equivalent ${count('equivalent')}, survived ${count('SURVIVED')}, no-op ${count('noop')}, errors ${count('error')}`);
for (const r of results.filter((y) => ['SURVIVED', 'noop', 'error', 'equivalent'].includes(y.status))) console.log(`  ${r.status.toUpperCase()}  ${r.x.name} ${r.note || ''}`);
process.exit(count('SURVIVED') || count('error') || count('noop') ? 1 : 0);
