// node --test tools/verify/trello_print_capture.test.mjs
// Loads the real helpers from testing/trello.js (and estimateTitle from testing/auth.js) by name and checks the decisions
// behind the print-layout PDF: the stylesheet rewrite, the forbidden-word check, the safe page breaks, the size plan and
// the PDF title. What needs a browser (html2canvas drawing the page, fonts, the logo, the real print) is not covered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const trelloSrc = readFileSync(join(root, 'testing', 'trello.js'), 'utf8');
const authSrc = readFileSync(join(root, 'testing', 'auth.js'), 'utf8');
const styleCss = readFileSync(join(root, 'testing', 'style.css'), 'utf8');

// A top-level function runs from "function name(" to the first closing brace in column 0
function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name + ' is not defined');
  const end = source.indexOf('\n}\n', start);
  assert.ok(end !== -1, 'no end found for ' + name);
  return source.slice(start, end + 2);
}

const ctx = vm.createContext({});
vm.runInContext(extractFunction(authSrc, 'estimateClientName'), ctx);
vm.runInContext(extractFunction(authSrc, 'estimateTitle'), ctx);
for (const line of trelloSrc.match(/^var _PRINT_[A-Z_]+ = [^\n]*$/gm) || []) vm.runInContext(line, ctx);
for (const name of ['_printCssAsScreen', '_forbiddenWords', '_chooseSafeBreaks', '_printSizePlan', '_printPdfTitle']) {
  vm.runInContext(extractFunction(trelloSrc, name), ctx);
}
const { _printCssAsScreen, _forbiddenWords, _chooseSafeBreaks, _printSizePlan, _printPdfTitle } = ctx;
const plain = (v) => JSON.parse(JSON.stringify(v));

test('constants: Letter content box in CSS px, and the size target is under the server limit', () => {
  assert.equal(ctx._PRINT_PX_W, 7.5 * 96);
  assert.ok(Math.abs(ctx._PRINT_PAGE_PX_H - 10.1 * 96) < 0.001);
  assert.ok(ctx._PRINT_TARGET_BYTES <= 1500000);
});

// ---- stylesheet rewrite ----
test('print rules apply on screen: "@media print" becomes "@media all"', () => {
  assert.equal(_printCssAsScreen('@media print { a { color: red } }'), '@media all { a { color: red } }');
  assert.equal(_printCssAsScreen('@media print{a{b:c}}'), '@media all {a{b:c}}');
  assert.equal(_printCssAsScreen('@media only print { a { b: c } }'), '@media all { a { b: c } }');
  assert.equal(_printCssAsScreen('@MEDIA PRINT { a { b: c } }'), '@media all { a { b: c } }');
});
test('screen-only rules can never match', () => {
  assert.equal(_printCssAsScreen('@media screen { a { b: c } }'), '@media not all { a { b: c } }');
  assert.equal(_printCssAsScreen('@media screen and (min-width: 1024px) { a { b: c } }'), '@media not all { a { b: c } }');
  assert.equal(_printCssAsScreen('@media only screen and (max-width:600px){a{b:c}}'), '@media not all {a{b:c}}');
});
test('queries that name neither print nor screen are left alone, and so is everything outside a query', () => {
  const css = '.x { color: red }\n@media (min-width: 768px) { .y { margin: 0 } }\n@media (max-width:600px){.z{top:1px}}\n.w { content: "print screen" }';
  assert.equal(_printCssAsScreen(css), css.replace('(max-width:600px){', '(max-width:600px) {'));
});
test('a list of queries is rewritten one by one', () => {
  assert.equal(_printCssAsScreen('@media screen, print { a { b: c } }'), '@media not all, all { a { b: c } }');
  assert.equal(_printCssAsScreen('@media print, (min-width: 5px) { a { b: c } }'), '@media all, (min-width: 5px) { a { b: c } }');
});
test('the real style.css: no print or screen query is left, and only query headers change', () => {
  const out = _printCssAsScreen(styleCss);
  const code = out.replace(/\/\*[\s\S]*?\*\//g, '');   // comments may still name the queries
  assert.ok(!/@media\s+(only\s+)?print\b/i.test(code), 'a print query is left');
  assert.ok(!/@media\s+(only\s+)?screen\b/i.test(code), 'a screen query is left');
  const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '');
  const printHeaders = (stripComments(styleCss).match(/@media\s+(only\s+)?print\b[^{]*{/gi) || []).length;
  assert.ok(printHeaders > 0);
  assert.equal((code.match(/@media all\b[^{]*{/g) || []).length >= printHeaders, true);
  // every line that is not an @media header is unchanged
  const a = styleCss.split('\n').filter((l) => !/@media/.test(l));
  const b = out.split('\n').filter((l) => !/@media/.test(l));
  assert.deepEqual(b, a);
});

// ---- forbidden words ----
test('forbidden words: each whole word is found, in any case, once each', () => {
  const found = plain(_forbiddenWords('Your Cost is high. MARKUP and Profit; the margin... Wholesale pricing. An Internal note. cost again'));
  assert.deepEqual(found.map((f) => f.word), ['cost', 'markup', 'profit', 'margin', 'wholesale', 'internal']);
  assert.ok(found[0].context.includes('Cost'));
});
test('forbidden words: parts of longer words are not matches', () => {
  for (const ok of ['costume', 'costs may vary', 'internalize', 'marginal', 'profitable', 'wholesaler', 'markups', 'Materials', 'Labor', 'ESTIMATE TOTAL', 'Retail']) {
    assert.deepEqual(plain(_forbiddenWords(ok)), [], ok);
  }
});
test('forbidden words: punctuation and line breaks around a word still match', () => {
  assert.equal(_forbiddenWords('(cost)').length, 1);
  assert.equal(_forbiddenWords('a\ncost\nb').length, 1);
  assert.equal(_forbiddenWords('Internal-only').length, 1);
});
test('forbidden words: the check can be run twice in a row with the same answer', () => {
  assert.equal(_forbiddenWords('cost').length, 1);
  assert.equal(_forbiddenWords('cost').length, 1);
  assert.equal(_forbiddenWords('').length, 0);
});

// ---- safe page breaks ----
const H = 1000;
test('breaks: short content is one page', () => {
  assert.deepEqual(plain(_chooseSafeBreaks([], 700, H)), [[0, 700]]);
  assert.deepEqual(plain(_chooseSafeBreaks([], 1000, H)), [[0, 1000]]);
});
test('breaks: with nothing to avoid, pages are full height and the last one is the remainder', () => {
  assert.deepEqual(plain(_chooseSafeBreaks([], 2500, H)), [[0, 1000], [1000, 2000], [2000, 2500]]);
});
test('breaks: a cut inside a span moves up to the top of the span', () => {
  assert.deepEqual(plain(_chooseSafeBreaks([[900, 1100]], 2000, H)), [[0, 900], [900, 1900], [1900, 2000]]);
});
test('breaks: a span that ends at the cut, or starts at it, is not a reason to move', () => {
  assert.deepEqual(plain(_chooseSafeBreaks([[800, 1000]], 1500, H)), [[0, 1000], [1000, 1500]]);
  assert.deepEqual(plain(_chooseSafeBreaks([[1000, 1200]], 1500, H)), [[0, 1000], [1000, 1500]]);
});
test('breaks: overlapping spans keep moving the cut up until it is clear', () => {
  assert.deepEqual(plain(_chooseSafeBreaks([[950, 1010], [900, 960]], 1600, H)), [[0, 900], [900, 1600]]);
});
test('breaks: a block taller than a page cannot be avoided, so the cut is hard', () => {
  assert.deepEqual(plain(_chooseSafeBreaks([[0, 1500]], 2000, H)), [[0, 1000], [1000, 2000]]);
});
test('breaks: every cut avoids every span that starts after its page does (random layouts)', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let n = 0; n < 200; n++) {
    const total = 500 + rnd() * 6000;
    const spans = [];
    for (let i = 0; i < 40; i++) { const top = rnd() * total; spans.push([top, top + 5 + rnd() * 400]); }
    const pages = _chooseSafeBreaks(spans, total, H);
    assert.equal(pages[0][0], 0);
    assert.equal(pages[pages.length - 1][1], total);
    pages.forEach(([a, b], i) => {
      assert.ok(b > a, 'empty page');
      assert.ok(b - a <= H + 0.5, 'page taller than the page');
      if (i > 0) assert.equal(a, pages[i - 1][1], 'pages are not contiguous');
      if (i < pages.length - 1) {
        for (const [top, bottom] of spans) {
          if (top > a + 0.5) assert.ok(!(top + 0.5 < b && b < bottom - 0.5), 'cut at ' + b + ' is inside [' + top + ', ' + bottom + ']');
        }
      }
    });
  }
});

// ---- size plan ----
test('size plan: starts at scale 2 and quality 0.85, quality steps down at each scale, then the scale steps down', () => {
  const plan = plain(_printSizePlan());
  assert.deepEqual(plan[0], { scale: 2, quality: 0.85 });
  assert.equal(plan.length, 9);
  for (let i = 1; i < plan.length; i++) {
    const a = plan[i - 1], b = plan[i];
    assert.ok(b.scale < a.scale || (b.scale === a.scale && b.quality < a.quality) || (b.scale < a.scale && b.quality > a.quality), 'plan does not step down at ' + i);
  }
  assert.deepEqual([...new Set(plan.map((p) => p.scale))], [2, 1.5, 1]);
  assert.ok(plan.every((p) => p.quality >= 0.65 && p.quality <= 0.85));
  assert.equal(new Set(plan.map((p) => p.scale + '/' + p.quality)).size, plan.length);
});

// ---- title ----
const data = { clientCompany: 'Atlantic Marine', boatName: 'Found Joy', boatMake: 'Sportsman', boatNumber: 'SY061', boatHIN: 'SMNFS101F425', estimateNumber: 'TE-20261204-0001' };
test('title: the same text the print uses as its file name; Itemized adds " (Itemized)"; Summary adds nothing', () => {
  const base = ctx.estimateTitle(data);
  assert.ok(base.length > 0);
  assert.equal(_printPdfTitle(data, 'summary'), base);
  assert.equal(_printPdfTitle(data, 'itemized'), base + ' (Itemized)');
});
test('title: anything other than itemized is the Summary title (never "(Internal)")', () => {
  assert.equal(_printPdfTitle(data, 'internal'), ctx.estimateTitle(data));
  assert.equal(_printPdfTitle(data, undefined), ctx.estimateTitle(data));
});
// Stage 3: addToTrello no longer uses the old html2canvas/jsPDF capture (those helpers and the tests above stay, unused). It guards against a
// double press, asks which version (Itemized and Internal only), saves, builds a clean snapshot of the view, asks the estimate-pdf function for
// the PDF, asks the user if that fails, creates the card, and only then attaches. The behaviour itself runs in estimate_snapshot_browser_check.py (flow).
test('capture: addToTrello (Stage 3 flow) guards, asks, saves, snapshots, requests the PDF, creates the card, then attaches the chosen view', () => {
  const wrapper = extractFunction(trelloSrc, 'addToTrello');
  assert.ok(wrapper.includes('_trelloAddBusy') && wrapper.includes('_addToTrelloRun()') && wrapper.includes('finally'));
  const body = extractFunction(trelloSrc, '_addToTrelloRun');
  assert.ok(!body.includes('_capturePrintPDF('));
  assert.ok(!trelloSrc.includes('_generateEstimatePDF'), 'the old jsPDF text generator is gone from trello.js');
  const steps = ['_snapView(window.currentPrintStyle)', '_pdfAskView(current)', 'saveCurrentEstimate', '_snapBuild(view, data)', '_pdfRequest(view, snap.html)',
    "confirm('The PDF could not be made (", "action: 'card'", "action: 'attach'", 'estimateFileName(data, _pdfFileLabel(view))'];
  const at = steps.map((s) => { const i = body.indexOf(s); assert.ok(i >= 0, 'missing: ' + s); return i; });
  assert.deepEqual(at, [...at].sort((x, y) => x - y), 'order: popup, save, snapshot, PDF, question, card, attach');
  assert.equal((body.match(/action: 'card'/g) || []).length, 1, 'exactly one place creates a card');
  assert.equal((body.match(/action: 'attach'/g) || []).length, 1, 'exactly one attach, never retried');
});
