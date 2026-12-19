# tools/verify

Checks for proving that a change to the site's HTML/CSS changed only what you meant it to. Built during the 2026-10-02 design-system consolidation and reused since. Needs Python 3 (run on 3.12), `git`, and a Chromium browser (Chrome or Edge). No packages to install. Everything resolves paths from this folder, so it works from any checkout; `CHEMCALC_SITE` overrides the site folder (default `testing/`).

## What is here

| File | What it does |
|---|---|
| `serve.py` | Serves the site (or a frozen copy) and receives snapshots posted by the browser pages below. |
| `freeze.py` | Exports the site as it was at a git revision, to use as a baseline. |
| `harness.html` | Browser page. Snapshots every element's computed style, layout rectangle, `::before`/`::after`, slider thumb, and forced hover/active/focus/visited states, at several widths. |
| `compare_snaps.py` | Diffs two snapshot labels element by element. |
| `group_diffs.py` | Groups those differences by property so intended changes stand out. |
| `outside_chatbot.py` | Same comparison, ignoring the library chatbot panel (its open/closed state is per browser origin, so two ports can differ). |
| `aggregate.py` | Lists every distinct non-layout change across a whole run, to check against what you meant to change. |
| `func.html` + `func_compare.py` | Drives each calculator with scripted inputs and compares what it displays (text, visible elements, slider positions) between two trees. |
| `css_checks.py` | Static checks, no browser: `integrity`, `dead`, `orphans`, `inventory` (see below). |
| `text_parity.py` | Proves page text and links are verbatim between two revisions. |
| `help_parity.py` | Proves each calculator page's visible "How it works" card (`#how-it-works`) matches its Help (?) dialog word for word. Run it after editing either copy. |
| `patchlib.py` | CRLF-safe scripted edits that stop unless a pattern matches exactly once. |
| `save_in_place_check.py` | Runs the real `auth.js`, `estimate.js` and `trello.js` in headless Chrome/Edge against a fake Supabase client that records every call (no live database, no sign-in). Checks that Save updates the estimate you opened instead of inserting a copy (T1-T12) plus six smoke checks on `estimate.html`. Stdlib only; serves `testing/` itself; `CHEMCALC_BROWSER` points at Chrome/Edge if it is not in a default location. Run it after touching the save path: `python tools/verify/save_in_place_check.py`. |
| `contact_form_check.py` | Runs the real `contact.html` in headless Chrome/Edge and checks the service picker: `?subject=` pre-selection, which fields are required for which services, the submitted payload (read from `FormData` with every submit cancelled; `formspree.io` is blocked, nothing is ever sent), Broken Link Report mode, and 375 px mobile. Stdlib only; `CHEMCALC_BROWSER` overrides the browser path. `python tools/verify/contact_form_check.py` |
| `mekp_system_switch_check.py` | Runs the real `mekpcalc.html` in headless Chrome/Edge and drives its visible Imperial/Metric and °F/°C buttons: the resin volume converts on a system switch (oz and quart to mL, gallon to liter, and back) so the catalyst result stays the same, one calculation per switch, a blank amount stays blank, the Key facts list in all three copies, and the Celsius temperature hint. `--inputs` prints cc and drops for six inputs entered directly, to compare two trees with `CHEMCALC_SITE`. Stdlib only; usage lines are in its docstring. `python tools/verify/mekp_system_switch_check.py` |
| `s1_text_check.py` | Runs the real pages in headless Chrome/Edge (analytics hosts and Supabase blocked) and checks the S1 text batch: the cloth temperature hint for polyester and epoxy in every band, in Celsius (Celsius first, Fahrenheit in brackets) and in Fahrenheit (identical to `f9ba3ee`); the cloth estimated cost shows a dash until a resin cost is entered; the MEKP Pro Quick Reference list; the estimate scope hint ("Pro users"); the Awlgrip card text and JSON-LD on `calculators.html`. `CHEMCALC_SITE` points it at another tree, such as a `freeze.py` copy. `python tools/verify/s1_text_check.py` |
| `batch_1212_check.py` | Runs the real `testing/` pages in headless Chrome/Edge (analytics hosts and Supabase blocked, `logCalculation` stubbed) and checks the 2026-12-12 batch through the visible controls: cloth Imperial default and Metric round trip (B1), review dates (B2), Alexseal reducer start values and amounts (B3, B6), MEKP notes (B4), cloth estimates note on screen and in print (B5), Awlgrip Topcoat accelerator and the Awlcraft/545/SE/HDT cases (B7), no empty Related Products block on the five calculators and the same links when data arrives (B8), the Awlgrip safety page menu (B9), the How We Compare product list (B10), the About wording (B11), the MEKP volume field limits (B12). `--only B3,B7` runs some sections; `CHEMCALC_SITE` points it at a scratch copy with a change reverted, to show a check fails. Port 9374. `python tools/verify/batch_1212_check.py` |
| `vendor_check.py` | Checks the libraries the site hosts itself in `testing/vendor/`: each file has the recorded SHA-256, the two Supabase files are those of the npm package for the version in `package.json`, no `supabase-js@` folder remains, every Supabase script tag names `/vendor/supabase-js/supabase.js`, nothing under `testing/` loads supabase-js or qrcodejs from another site, and `.github/dependabot.yml` still watches `package.json` and targets `clear-testing`. No browser, no network. `python tools/verify/vendor_check.py` |
| `contrast_check.py` | Measures text contrast in the five calculators' result panels (desktop and phone, signed out and Pro on a fake Supabase client, every product, system, method, input mode and accelerator, then everything still hidden unhidden) and on the text the 2026-12-13 batch added outside them. Fails under 4.5:1 (3:1 for large text). `--noticed` also lists low-contrast text elsewhere on every page without failing; `--values` prints every ratio. DevTools port 9375. `python tools/verify/contrast_check.py` |
| `batch_1213_check.py` | The 2026-12-13 batch: Awlgrip brushing reducer blends on screen, in the email copy (captured, never sent, within the server limit) and on the one-page print sheet (R1); a cloth page that opens in Celsius is calculated in Celsius (R2); after Back every calculator comes up fresh, so unit buttons and math agree (BACK); every sitemap `lastmod` equals the page's last commit date (DATES). `--only R1,BACK` runs some sections; `CHEMCALC_SITE` points it at another tree. Port 9377. `python tools/verify/batch_1213_check.py` |
| `outside_host_check.py` | Loads every page with cdn.jsdelivr.net, code.jquery.com, stackpath.bootstrapcdn.com and cdnjs.cloudflare.com blocked in turn, and with all allowed. Fails if a script of ours throws, or if something that is not the blocked library's own job stops working (Supabase client, Help and Log In dialogs, calculator results, Related Products, QR on print, estimator startup, Add Task, draft links, History list). Needs the network for the hosts it leaves open. Port 9376. `python tools/verify/outside_host_check.py` |
| `batch_1214_check.py` | The 2026-12-14 batch on the real pages (Supabase and analytics blocked, nothing is sent). K2: the Awlgrip reducer or activator suggested at 40, 65, 72, 77, 95 and 110°F for every product and method, the list and the user's own choice, the application-range and M3066 notices, the °F/°C switch, the email copy and the one-page print sheet. K3: Epifanes weight units (exactly 2/3 and 1/3), the "On a scale" line, the whole-kit note, Area to cover with a weight unit, email, print and analytics. K4: updating the Trello card an estimate is already on (faked function answers). K5d: the cloth and MEKP emails and sheets carry the screen's notes and amounts. |
| `amounts_check.py` | The figures the Awlgrip, Epifanes, cloth and MEKP calculators compute for every product, method, unit and system, compared with `amounts_baseline.json` (captured from commit 4e9743b). Labels are not compared. `--capture` rewrites the baseline: only do that when a change to the math was asked for. |
| `trello_card_amounts_check.py` | On the real estimate page (Trello, Supabase and the PDF service faked; the browser clock and zone fixed): each task line on the card carries the Labor Subtotal the page shows, hours show two decimals when needed, a repair with no name is listed as "Repair Task <id>", **Rate** and **Materials** follow **Total**, everything else is as 07eea64 wrote it, nothing is asked, saved or sent when the task prices plus materials do not equal the total, a new card's PDF is V1, an update keeps the user's own text above and below ChemCalc's lines and never renames the card, stops when the merged description is over 16384 characters, and the update comment says when and by whom (no "by" when the account has no name). |
| `trello_card_update.test.mjs` | `node --test`: the card description and its sum check, hours formatting, where ChemCalc's own lines sit in a description and how a new block replaces them, which PDFs on a card are this estimate's and what version numbers they get, what changed since the card was written, and the comment text. |
| `build_compare.test.mjs` | `node --test`: `build_compare.mjs --check` ignores line endings (CRLF or LF) and still reports a real difference. |
| `deploy_workflow.test.mjs` | `node --test`: the deploy workflow keeps the top-level licence off the server but sends the vendor ones, uses current `actions/*` majors, and pins third-party actions to a commit. |
| `supabase_library_check.py` | The real hosted Supabase library with only `fetch` faked (nothing is sent): the version that runs, sign-in state on every page that loads it, Related Products, History, save in place, the Trello call, Email Me and its analytics rows, sign in, and sign out with and without a reachable server. `--json FILE` writes every request the site made, to compare two trees. Port 9378. `python tools/verify/supabase_library_check.py` |
| `awlgrip_reducer_check.py` | Runs the real `awlgrip.html` in headless Chrome/Edge (analytics hosts and Supabase blocked) and drives its visible product, spray/roll, volume, area and waste controls: Awlgrip Topcoat (25% spray, 20% roll/brush) and 545 Epoxy Primer (25% spray, 10% roll/brush) apply their reducer percent to base + converter (twelve rows: 1 gal base, and 100 ft2 at waste 0 and at the default waste, spray and roll/brush, for each), and Awlcraft 2000/3000, Awlcraft SE and Awlgrip HDT Clear still give their fixed values. `CHEMCALC_SITE` points it at another tree; DevTools port 9373. `python tools/verify/awlgrip_reducer_check.py` (`--dump` prints the measured values and asserts nothing) |
| `comment_rule_check.py` | Fails on a comment, in the site's pages, scripts and styles and in the tools, that holds a person's or agent's name, a date, a commit-like hex string, a work-item label, a hand-off word, or commented-out code. Library and compare-page markers, licence notices and tool directives are not counted. Reports `supabase/functions` as known leftovers without failing. |
| `htaccess_check.py` | Applies the 403 rules of `.htaccess` and `testing/.htaccess` to file paths: source, tool and build files are refused, public files and every tracked page asset are not, the two files differ only by the staging noindex block, and `manifest.json` gets `no-cache, must-revalidate` from one `FilesMatch` rule that matches no other public file while pages, scripts, styles and images keep their values. No server or browser needed. |
| `training_page_check.py` | The Training page and the pages that point to it: every approved line word for word where it belongs, the five Book links, the JSON-LD against what the page shows, the Services card and Help lines, the home page link, the contact form's option field, `llms.txt` and the sitemap entry. No server or browser needed. |
| `affiliate_links_check.py` | The Related Products links on the five calculators with the product list answered at once, late and with an error: the same links either way, none when it is unavailable, and no "not found" warning while it is empty. `--dump FILE` writes every reading, to compare two trees. |
| `script_tags_check.py` | Every page loads the account script from one address with no query string, and no page loads a library for drawing a PDF in the browser. |
| `icons_check.py` | Every page that carries the shared head block, and the block itself, link `/favicon.ico`, `/icons/chemcalc-icon.svg` and `/icons/chemcalc-apple-touch-icon-180.png` and no other icon; `manifest.json` keeps its name, start address and colours and lists exactly the five ChemCalc icons with their sizes, types and purposes; every icon file exists, has its recorded SHA-256 and the pixel size its name gives; `icons/icon-180.png`, `icon-192.png` and `icon-512.png` hold the same bytes as the matching ChemCalc icons. |
| `saved_clients_check.py` | Saved clients and boats in the Pro estimator, on the real estimate page with a fake Supabase client that keeps the `clients` and `client_boats` tables in memory (nothing is sent): the Find a saved client and Saved boats fields are absent for a guest and a free user and present for Pro; finding a client by company, name, phone and email; choosing fills the client fields, one boat fills by itself, the Saved boats field lists a client's boats newest first and filters them by HIN, name, number, make and model (a dealer with 30 boats); a dealer's new contact stays one client and an empty field never empties a saved value; both rows are hidden when printing; saving creates a client and boat then updates them without a copy, a client matched by the rule is updated, a failed client save leaves the estimate saved and shows the failure line; New Estimate clears and loading restores the ids; the Saved Clients section adds, edits and deletes clients and boats; with the tables missing or unreachable it is all hidden and saving sends the same requests as before (`--baseline TREE` compares them with another tree); contrast of every new text at 1280 and 375 px. `supabase/migrations/proposed/saved_clients/test/*.test.mjs` (`node --test`, PGlite) rehearses the proposed tables and the import with the one shared matching fixture, which the SQL and `testing/clients.js` must both satisfy. |
| `trello_add_flow.test.mjs` | `node --test`: the order of the steps in Add to Trello, and no in-browser PDF capture in `trello.js` or `estimate.html`. |
| `retry_once.py`, `retry_once_check.py` | A browser check that fails only on a bare "Script error." or a failed load whose every address has exactly the host of an outside code host runs once more and prints `retried once:`; an error with its own message never does. The check proves which failures repeat. |
| `full_run.py`, `last_full_run.md` | Runs the checks and the Node suites and writes the record: commit, date, environment, the checks folder's free space before and after, what was left behind, each result, every failing line and the known failures. `--jobs N` runs N checks at a time, `--changed` runs only the checks that read a changed file, `--only NAME ...` runs named checks, `--matrix` prints the jobs of the GitHub workflow (see "Which checks run when"). The run fails if anything is left behind, if the checks folder holds more than 1 GB besides `snaps/` and `frozen/`, if a check browser is still running, or if a check read a file or wrote into the repository against `check_inputs.json`. A code-tier batch reads the record as its "before" and overwrites it in its last commit. |
| `check_inputs.json`, `read_trace.mjs` | The repository files each check reads (a path, `dir/*` for the files of a folder, `dir/**` for everything below it, `**` for any file), written by `full_run.py --write-map` from what a full run saw the checks open (`common.py` records it for Python, `read_trace.mjs` for Node) plus the few reads that go through git, listed in `EXTRA_INPUTS` in `full_run.py`. Every run compares what each check read with its entry and fails with an `inputs_map` line when a check read a file its entry does not list, so the file cannot go out of date unnoticed. |
| `.github/workflows/checks.yml` | Runs every check on GitHub on each push to `clear-testing` (see "Which checks run when"). |
| `checks_dir_check.py`, `checks_dir.mjs` | The Node helper for the checks folder (the Python one is in `common.py`), and the check of the rules below: where the folders are, that every way a run can end removes them, that the next run removes what a stopped one left, that an unavailable folder stops a run first, and that no script makes a temporary folder or file outside the helpers. No browser. |

## Where the checks write

Every file the checks write goes under one folder, set by the user environment variable `CHEMCALC_CHECKS_DIR` (here `F:\Claude_temp\chemcalc-checks`). When it is not set, the folder is `chemcalc-checks` in the system temp folder. A program started before the variable was saved reads the saved value from the user's registry settings on Windows.

If the variable is set and its drive or parent folder is missing, every Python and Node check stops first with `checks folder <path> is not available` and writes nothing. It never falls back to another drive. The folder is `common.py` for Python (`CHECKS`, `make_dir`, `remove`) and `checks_dir.mjs` for Node (`CHECKS`, `workDir`, `removeTree`); the checks own that subfolder only.

| Folder | Holds | Removed |
|---|---|---|
| `profiles/` | One browser profile per run (about 7 MB: no component downloads, no background services, a 1 MB cache) | When the run ends, however it ends |
| `work/` | Work folders of the mutation scripts and tests, and of `full_run.py` and `retry_once_check.py` | When the run ends |
| `tmp/` | The temporary folder of each browser, and of each program `full_run.py` starts (`TEMP` points there for them) | When the run ends |
| `ports/` | One empty-looking file per DevTools port in use, holding the id of the process that claimed it | When the browser closes; a file whose process has ended is removed at the start of the next run |
| `snaps/` | Snapshots `serve.py` receives | Never by a run; delete it by hand |
| `frozen/` | Trees `freeze.py` writes when it is given no folder | Never by a run; delete it by hand |

Each run removes its folders when it ends normally, fails, raises or is stopped with Ctrl+C or a terminate signal. A folder that cannot be removed is retried for ten seconds, then printed as `FAIL  left behind: <path>, <size>` and the run exits non-zero. A browser is tied to its Python process (a Windows job object), so ending that process from outside ends the browser; the profile it leaves is removed at the start of the next run. At the start of every script, folders in `profiles/`, `work/` and `tmp/` whose owning process (the number in the folder name) has ended are removed, unless a check browser is listening on a DevTools port (9372-9411). A browser check claims its DevTools port by creating `ports/<port>` (its own port first, the next free one when that is taken), so checks run at the same time never share a port. Bytecode is not written: each script sets `sys.dont_write_bytecode` before importing another script.

## Which checks run when

**During a batch** (on this PC, before pushing): `python tools/verify/full_run.py --changed --jobs 4`. It lists the files changed since `origin/clear-testing` (committed, uncommitted and new), runs the checks whose entry in `check_inputs.json` lists a changed file, four at a time, and prints each result line. Nothing else runs. Changing `full_run.py`, `common.py`, `read_trace.mjs`, `trace/sitecustomize.py` or `check_inputs.json` runs every check. The line `not read by any check` names a changed file no check opens. A file a check starts reading, or a new check, is added to the map with `full_run.py --jobs 4 --write-map` (a full run).

**On push** (GitHub): every push to `clear-testing` (and to a branch named `ci-try/...`) starts the Checks workflow: one job per group of checks in `GITHUB_JOBS` in `full_run.py` (14 jobs, all at once; the GitHub run takes about 8 minutes), each printing its result lines in its log and as a table on the run's summary page; the last job, `All checks`, is red when any job is. `full_run.py --matrix` stops the workflow when a check is in no job, so a new check cannot be left out. It needs no secret and makes no request to Supabase, Trello, Stripe, Resend, Formspree, chemcalc.co or testing.chemcalc.co; the checks block those hosts themselves and pages still load their libraries from the outside code hosts, as in a local run.

**Before an upload**: the Checks run for the commit that holds the files to upload is green (every job, read on the run page), the Deploy run for it succeeded, (`LOCAL_ONLY` in `full_run.py`, the checks GitHub cannot run, is empty). A commit pushed after the last green run is checked again by its own run. A full run on this PC (`python tools/verify/full_run.py --jobs 4`, about 13 minutes) is only needed when GitHub cannot run, and to refresh `last_full_run.md`.

The mutation scripts run their mutants at the same time (`--jobs`, default 8 for `saved_clients_mutation.mjs`, `--browsers` for the browser mutants of `estimate_logo_mutation.mjs`), each in a copy or a browser of its own, and stop a mutant at its first failing test; `saved_clients_mutation.mjs --every-test` runs every test file for every mutant and prints which file killed it.

## Before/after visual check

1. Freeze the baseline and serve both trees, each on its own port:
   ```
   python tools/verify/freeze.py <rev-before>                    # prints the frozen folder (in the checks folder's frozen/)
   python tools/verify/serve.py 8802 --root <that folder>        # baseline
   python tools/verify/serve.py 8801                             # your working tree
   ```
2. In the browser open, and wait until the page says `DONE`:
   ```
   http://127.0.0.1:8802/__harness.html?label=before&pages=index,about&widths=375,768,1440
   http://127.0.0.1:8801/__harness.html?label=after&pages=index,about&widths=375,768,1440
   ```
   Parameters: `label` (output folder under `snaps/`), `pages` (names without `.html`), `widths` (default 375,768,1440), `reveal=1` (also unhide everything a page hides until its script shows it: results, notes, advisories, slider rows; use it for the calculators).
3. Compare:
   ```
   python tools/verify/compare_snaps.py before after
   python tools/verify/group_diffs.py before after about-1440 --skip-rect
   python tools/verify/outside_chatbot.py before after
   ```
   Output goes to `snaps/` in the checks folder.

## Calculator behavior

Open `/__func.html?label=before` on the baseline server and `/__func.html?label=after` on the live one (optional `pages=`), then `python tools/verify/func_compare.py before after`.

## Static checks

- `css_checks.py integrity [--base REV]`: comments and braces balanced; selectors added/removed vs REV. A literal `*/` inside a comment body closes it early and swallows the rules after it.
- `css_checks.py dead [--base REV]`: classes the CSS names that no page uses, new since REV. Catches a compound selector (`.x:first-child`) still naming a class you removed from the markup.
- `css_checks.py orphans --base REV`: classes whose CSS you deleted but markup or JS still uses. An id that looks like a class name is reported too (e.g. `cloth-temp-advisory`, an element id); check the hit.
- `css_checks.py inventory`: duplicated declaration groups, i.e. candidates to share.
- `text_parity.py --pages privacy,terms --base REV [--map-headings h3:h2] [--skip-class legal-doc-sidebar]`: every heading, paragraph, list item, and link must match. Also run `python testing/sync_library.py --check` for the Library blocks.

## Reading results, and what this cannot see

- First capture the same tree twice and compare: it should be 0 differences. That is your noise floor.
- Capture the baseline with the same harness version as the "after"; a newer probe (e.g. the slider thumb) otherwise shows up as a difference.
- The harness waits for each page's element count to stop changing (some pages fill in data after load), switches transitions off before reading forced states (otherwise a fading hover reads its starting value), and strips the server port from URLs.
- Not covered: print layouts, real `:visited` rendering (browsers hide it from scripts), other browsers, and JS states the scripts do not drive.

## Updating a hosted library

The site serves two third-party libraries from `testing/vendor/` instead of loading them from another site. **Nothing updates production automatically.**

**Supabase client** (`supabase-js`) is served from `testing/vendor/supabase-js/`. The path has no version in it; the version is the one in `package.json`. Dependabot looks once a month (`.github/dependabot.yml`) and opens a pull request against `clear-testing` that changes only `package.json`. Major versions are ignored. `vendor_check.py` fails on that change until the new files are in place. Do not merge the pull request on its own.

### How to take a Dependabot update

1. In an empty folder outside the repo: `npm pack @supabase/supabase-js@VERSION --ignore-scripts`, and check the tarball's SHA-512 against `npm view @supabase/supabase-js@VERSION dist.integrity`. Read the release notes on GitHub. Run nothing from the package.
2. Copy `package/dist/umd/supabase.js` and `package/LICENSE` over the two files in `testing/vendor/supabase-js/`, byte for byte.
3. Set the version in `package.json` and add the two files' SHA-256 under that version in `vendor_check.py`.
4. Run `python tools/verify/vendor_check.py`, `python tools/verify/supabase_library_check.py` and the other suites.
5. Commit and push to `clear-testing`, and close the Dependabot pull request.
6. The production upload is then the one file `vendor/supabase-js/supabase.js` (plus `LICENSE` if it changed). No page changes.

Take the file from the npm package, not from the short jsDelivr address: jsDelivr adds its own comment to the top of that response, so the hashes differ although the code is the same.

**QR code** (`qrcodejs`). It is one pinned GitHub commit (`06c7a5e` of `davidshimjs/qrcodejs`) with no package, so Dependabot cannot watch it.

## Trello Edge Function (supabase/functions/trello)

- `node --test tools/verify/trello_handler.test.mjs`: 31 unit tests of `handler.ts` against a fake Auth + PostgREST + Trello world (`trello_fakes.mjs`). Node 22.18+/24 runs the .ts directly; no Deno needed. Covers identity (anon key, garbage, spoofed body ids), CORS, validation, secret-free responses and logs, connect/disconnect.
- `node tools/verify/trello_fn_server.mjs PORT ALLOWED_ORIGIN...`: the same real handler behind a local HTTP server, for the browser test `forge-harness/cdp_trello_server.py` (real preflight and CORS). Stop it when done.
- The fakes copy what the real services answered on 2026-10-08 (Auth: 403 `bad_jwt` for the anon key and for garbage; PostgREST: `PATCH ...&select=id` with `Prefer: return=representation` answers `[{id}]` for your row and `[]` otherwise). Re-check them if Supabase behaviour changes.
