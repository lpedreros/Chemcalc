// node --test tools/verify/estimate_snapshot_inventory.test.mjs      (PRINT_INVENTORY=1 prints the table in the form the test holds)
// P2 of the Stage 3 dispatch. testing/estimate.html is parsed as text and EVERY element that carries
//   class token d-none, d-print-none, help-popover, a class token starting with "modal", or the hidden attribute
// must be in the table below with its verdict for the snapshot the client builds for the server:
//   DELETE          the node (with its subtree) is not sent: print hides it, or it is a dialog / help text
//   KEEP-ALL-VIEWS  print shows it although it carries d-none (.print-header-block): only the token is removed
//   KEEP-SUMMARY-ONLY  print shows it in the Summary view only (#customerSummary): token removed there, node deleted in Itemized and Internal
// The test fails when the page has a node that is not in the table and when the table has a node the page no longer has.
// Rows are matched by name + tokens (name = tag#id, or tag.firstClass when there is no id); the line number is for the reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PAGE = new URL('../../testing/estimate.html', import.meta.url);
const TOKEN = (t) => t === 'd-none' || t === 'd-print-none' || t === 'help-popover' || t.startsWith('modal');

export function inventory(html) {
  // blank out comments, scripts and styles (keeping line breaks) so that their text is never read as markup
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  const text = html.replace(/<!--[\s\S]*?-->/g, blank).replace(/<script\b[\s\S]*?<\/script>/gi, blank).replace(/<style\b[\s\S]*?<\/style>/gi, blank);
  const tagRe = /<([a-zA-Z][\w:-]*)((?:\s+[^\s=>/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g;
  const rows = [];
  let m;
  while ((m = tagRe.exec(text))) {
    const tag = m[1].toLowerCase();
    const attrs = {};
    for (const a of m[2].matchAll(/([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    const classes = (attrs.class || '').split(/\s+/).filter(Boolean);
    const tokens = classes.filter(TOKEN);
    if ('hidden' in attrs) tokens.push('[hidden]');
    if (!tokens.length) continue;
    const name = attrs.id ? `${tag}#${attrs.id}` : classes[0] ? `${tag}.${classes[0]}` : tag;
    rows.push({ name, tokens: tokens.join(' '), line: text.slice(0, m.index).split('\n').length });
  }
  return rows;
}

// [name, tokens, verdict, line at the time of writing]
const KEEP_ALL = 'KEEP-ALL-VIEWS';
const KEEP_SUM = 'KEEP-SUMMARY-ONLY';
const TABLE = [
  ["div.print-header-block", "d-none", KEEP_ALL, 143],
  ["header.header", "d-print-none", 'DELETE', 266],
  ["a#navHistoryLink", "d-none", 'DELETE', 287],
  ["div.mp-hero", "d-print-none", 'DELETE', 293],
  ["div#helpEstimateInfo", "help-popover", 'DELETE', 330],
  ["div#expiryWarning", "d-none", 'DELETE', 358],
  ["div#helpClientInfo", "help-popover", 'DELETE', 369],
  ["div#helpVesselInfo", "help-popover", 'DELETE', 409],
  ["div#helpMaterials", "help-popover", 'DELETE', 442],
  ["th.col-drag", "d-print-none", 'DELETE', 458],
  ["th.col-actions", "d-print-none", 'DELETE', 465],
  ["td.col-drag", "d-print-none", 'DELETE', 471],
  ["td.col-actions", "d-print-none", 'DELETE', 474],
  ["p.amazon-disclosure-note", "d-print-none", 'DELETE', 479],
  ["button.btn-add-row", "d-print-none", 'DELETE', 480],
  ["div.text-center", "d-print-none", 'DELETE', 485],
  ["div#helpScope", "help-popover", 'DELETE', 496],
  ["div.scope-snippet-row", "d-print-none", 'DELETE', 499],
  ["p.scope-hint", "d-print-none", 'DELETE', 506],
  ["p.scope-hint", "d-print-none", 'DELETE', 507],
  ["div.est-toolbar", "d-print-none", 'DELETE', 515],
  ["p.est-format-help", "d-print-none", 'DELETE', 536],
  ["div#helpSummary", "help-popover", 'DELETE', 551],
  ["div#customerSummary", "d-none", KEEP_SUM, 556],
  ["div#depositCalcBlock", "d-print-none d-none", 'DELETE', 580],
  ["input#depositCustomPct", "d-none", 'DELETE', 593],
  ["div#depositSummaryBlock", "d-none", 'DELETE', 598],
  ["div#internalSummary", "d-none", 'DELETE', 611],
  ["div.est-actions", "d-print-none", 'DELETE', 631],
  ["div#helpTerms", "help-popover", 'DELETE', 646],
  ["section#historyPreview", "d-print-none", 'DELETE', 670],
  ["div#histPrevPro", "d-none", 'DELETE', 685],
  ["div#histPrevEmpty", "d-none", 'DELETE', 692],
  ["div#histPrevLoading", "d-none", 'DELETE', 697],
  ["ul#histPrevList", "d-none", 'DELETE', 698],
  ["div#taskStarterModal", "modal-overlay", 'DELETE', 704],
  ["div.modal-box", "modal-box modal-wide", 'DELETE', 705],
  ["button.modal-close", "modal-close", 'DELETE', 706],
  ["h3.modal-title", "modal-title", 'DELETE', 707],
  ["p.modal-sub", "modal-sub", 'DELETE', 708],
  ["div#upgradeModal", "modal-overlay", 'DELETE', 737],
  ["div.modal-box", "modal-box modal-wide", 'DELETE', 738],
  ["button.modal-close", "modal-close", 'DELETE', 739],
  ["h3.modal-title", "modal-title", 'DELETE', 740],
  ["div#trelloPdfChoiceModal", "modal-overlay", 'DELETE', 788],
  ["div.modal-box", "modal-box", 'DELETE', 789],
  ["button#trelloPdfChoiceClose", "modal-close", 'DELETE', 790],
  ["h3#trelloPdfChoiceTitle", "modal-title", 'DELETE', 791],
  ["p.modal-sub", "modal-sub", 'DELETE', 792],
  ["div#loadDraftModal", "modal-overlay", 'DELETE', 799],
  ["div.modal-box", "modal-box modal-wide", 'DELETE', 800],
  ["button.modal-close", "modal-close", 'DELETE', 801],
  ["h3.modal-title", "modal-title", 'DELETE', 802],
  ["p.modal-sub", "modal-sub", 'DELETE', 803],
  ["p#noSavedMsg", "modal-footer-link", 'DELETE', 805],
  ["footer.est-footer", "d-print-none", 'DELETE', 812],
  ["div#floatActionPanel", "d-print-none", 'DELETE', 832],
  ["button#helpFloatBtn", "d-print-none", 'DELETE', 877],
  ["div#helpModal", "modal-overlay", 'DELETE', 883],
  ["div.modal-box", "modal-box", 'DELETE', 884],
  ["button.modal-close", "modal-close", 'DELETE', 885],
  ["h3.modal-title", "modal-title", 'DELETE', 889],
  ["p.modal-sub", "modal-sub", 'DELETE', 891],
  ["h3.modal-title", "modal-title", 'DELETE', 906],
  ["p.modal-sub", "modal-sub", 'DELETE', 908],
  ["div#feedbackBtn", "d-print-none", 'DELETE', 923],
];

const key = (r) => `${r.name} | ${r.tokens}`;

test('P2 every page node that carries a print-hiding or dialog token is in the table, and the table lists no node the page lacks', () => {
  const rows = inventory(readFileSync(PAGE, 'utf8'));
  if (process.env.PRINT_INVENTORY) {
    const verdict = (r) => (r.name === 'div.print-header-block' ? KEEP_ALL : r.name === 'div#customerSummary' ? KEEP_SUM : 'DELETE');
    console.log(rows.map((r) => `  [${JSON.stringify(r.name)}, ${JSON.stringify(r.tokens)}, ${verdict(r) === 'DELETE' ? "'DELETE'" : verdict(r) === KEEP_ALL ? 'KEEP_ALL' : 'KEEP_SUM'}, ${r.line}],`).join('\n'));
  }
  const want = new Map();
  for (const [name, tokens] of TABLE) want.set(`${name} | ${tokens}`, (want.get(`${name} | ${tokens}`) || 0) + 1);
  const have = new Map();
  for (const r of rows) have.set(key(r), (have.get(key(r)) || 0) + 1);
  const extra = [...have].filter(([k, n]) => n > (want.get(k) || 0)).map(([k]) => `${k} (line ${rows.find((r) => key(r) === k).line})`);
  const missing = [...want].filter(([k, n]) => n > (have.get(k) || 0)).map(([k]) => k);
  assert.deepEqual(extra, [], 'the page has nodes that are not in the table: decide DELETE or KEEP for each and add a row');
  assert.deepEqual(missing, [], 'the table lists nodes the page no longer has: remove the rows');
  // only these two nodes are ever kept, everything else is DELETE
  for (const [name, , verdict] of TABLE) {
    if (name === 'div.print-header-block') assert.equal(verdict, KEEP_ALL);
    else if (name === 'div#customerSummary') assert.equal(verdict, KEEP_SUM);
    else assert.equal(verdict, 'DELETE', name);
  }
});

test('the scanner itself: tokens, hidden attribute, comments and scripts', () => {
  const html = '<div class="a d-none b"></div><!-- <p class="d-none"> --><script>var s = \'<i class="d-none">\';</script><span hidden></span><div id="x" class="modal-box" onclick="a>b"></div><p class="modalish">';
  assert.deepEqual(inventory(html).map(key), ['div.a | d-none', 'span | [hidden]', 'div#x | modal-box', 'p.modalish | modalish']);
});

// The chat block is not in estimate.html: testing/chatbot.js injects it into every page. It is the one node the print stylesheet hides by id
// (not by a d-none token), so the table above cannot list it; this test pins what the snapshot builder relies on.
test('P2 the Pro chatbot: injected as ONE top-level block with the id the snapshot builder removes, and saved in the format the tests seed', () => {
  const bot = readFileSync(new URL('../../testing/chatbot.js', import.meta.url), 'utf8');
  const page = readFileSync(PAGE, 'utf8');
  const trello = readFileSync(new URL('../../testing/trello.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../../testing/style.css', import.meta.url), 'utf8');
  assert.match(page, /<script src="\/chatbot\.js"><\/script>/, 'estimate.html loads chatbot.js');
  assert.equal((bot.match(/<div id="chemcalc-chatbot">/g) || []).length, 1, 'chatbot.js injects one block with that id');
  assert.match(bot, /insertAdjacentHTML\('beforeend'/, 'appended to body');
  assert.match(bot, /history\.push\(\{ cls: m\.className, html: m\.innerHTML \}\)/, 'saved format [{cls, html}] (the tests seed exactly this)');
  assert.match(bot, /const HISTORY_KEY = 'chatbot_history'/);
  assert.match(css, /#chemcalc-chatbot \{ display: none !important; \}/, 'print hides it by id');
  assert.match(trello, /if \(id === 'chemcalc-chatbot'\) \{ remove\(el\); return; \}/, 'the snapshot builder removes it in every view, as the first rule');
  const clean = trello.slice(trello.indexOf('function _snapCleanTree'));
  assert.ok(clean.indexOf("id === 'chemcalc-chatbot'") < clean.indexOf('var hiddenToken'), 'before the other rules');
  assert.ok(clean.indexOf("id === 'chemcalc-chatbot'") < clean.indexOf('if (customer)'), 'not conditional on the customer views');
});
