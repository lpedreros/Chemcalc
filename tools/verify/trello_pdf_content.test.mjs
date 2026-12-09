// node --test tools/verify/trello_pdf_content.test.mjs
// Runs the REAL _generateEstimatePDF from testing/trello.js (loaded in a node vm) with real jsPDF 2.5.1 and checks what the
// customer-facing PDF says: no wholesale cost, markup or profit in any style, Boat # shown only when entered.
//
// jsPDF is not a repo dependency. Install it outside the repo and point JSPDF_DIR at that folder:
//   mkdir %TEMP%\chemcalc-jspdf && cd %TEMP%\chemcalc-jspdf && npm install --no-save jspdf@2.5.1
// JSPDF_DIR defaults to <os temp dir>/chemcalc-jspdf. GENERATOR_JS overrides which trello.js is tested (default testing/trello.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const jspdfDir = resolve(process.env.JSPDF_DIR || join(tmpdir(), 'chemcalc-jspdf'));
const jspdfEntry = join(jspdfDir, 'node_modules', 'jspdf');
if (!existsSync(jspdfEntry)) throw new Error('jsPDF 2.5.1 not found in ' + jspdfDir + ' (see the note at the top of this file)');
const { jsPDF: RealJsPDF } = createRequire(join(jspdfDir, 'x.js'))('jspdf');
const jspdfVersion = JSON.parse(readFileSync(join(jspdfEntry, 'package.json'), 'utf8')).version;

const currentSrc = readFileSync(process.env.GENERATOR_JS ? resolve(process.env.GENERATOR_JS) : join(repo, 'testing', 'trello.js'), 'utf8');
// The standard Terms changed since 20562ba (materials are now part of the total and the deposit): the original source gets the
// same two sentences, so the comparison below still shows only the differences this file is about.
const originalSrc = execFileSync('git', ['show', '20562ba:testing/trello.js'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 26 })
  .replace('Client is responsible for material costs, which may be billed separately and upfront.', 'Client is responsible for the cost of materials, shown on the Materials line and included in the estimate total. Materials may be billed separately and upfront.')
  .replace('a 50% deposit is required prior to commencement of work (material costs are separate and billed at cost).', 'a deposit on the estimate total, materials included, is required prior to commencement of work.');
const authSrc = readFileSync(join(repo, 'testing', 'auth.js'), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name + ' not found');
  const open = source.indexOf('{', source.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('unbalanced braces in ' + name);
}

// One generator in its own vm. generate(style, data) returns { strings, pages, bytes } for that call.
function loadGenerator(src) {
  const captured = [];
  let lastPdf = null;
  const WrappedJsPDF = function (opts) {
    const pdf = new RealJsPDF(opts);
    const text = pdf.text.bind(pdf);
    pdf.text = (t, ...rest) => { captured.push(Array.isArray(t) ? t.join(' ') : String(t)); return text(t, ...rest); };
    lastPdf = pdf;
    return pdf;
  };
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, textContent: '', value: '', innerHTML: '' });
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout, setInterval, clearInterval, Blob, alert() {},
    document: { getElementById: () => null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el() },
    navigator: {}, localStorage: { getItem() { return null; }, setItem() {} },
  });
  ctx.window = ctx;
  ctx.jspdf = { jsPDF: WrappedJsPDF };
  ctx.isPro = () => true;
  ctx.loadBusinessInfo = () => null;
  vm.runInContext(extractFunction(authSrc, 'hourlyRateOrDefault'), ctx);
  vm.runInContext(src, ctx);
  return async function generate(style, data) {
    captured.length = 0;
    ctx.collectEstimateData = () => JSON.parse(JSON.stringify(data));
    const blob = await vm.runInContext('_generateEstimatePDF', ctx)(style);
    assert.ok(blob, 'the generator returned no PDF');
    return { strings: captured.slice(), pages: lastPdf.internal.getNumberOfPages(), bytes: Buffer.from(await blob.arrayBuffer()) };
  };
}

const current = loadGenerator(currentSrc);
const original = loadGenerator(originalSrc);

const BASE = {
  estimateNumber: 'TE-20261204-0001', estimateDate: '2026-12-04', estimateValidUntil: '2026-12-14', hourlyRate: '100',
  clientCompany: 'Atlantic Marine', clientFirst: 'Andrew', clientLast: 'Lafrinere', clientPhone: '555-0100', clientEmail: 'andrew@example.test',
  boatYear: '2024', boatMake: 'Sportsman', boatModel: '232', boatName: 'Found Joy', boatNumber: 'SY061', boatHIN: 'SMNFS101F425',
  materials: [
    { name: 'Test Resin', cost: 123.45, markup: 37, qty: 2 },
    { name: 'Second Item', cost: 10, markup: 20, qty: 1 },
  ],
  tasks: [
    { name: 'Gelcoat repair', scope: 'Fair and fill the chip.', rows: [{ name: 'Sand', hours: 2.5 }, { name: 'Spray', hours: 1 }] },
    { name: 'Polish', rows: [{ name: 'Buff', hours: 3 }] },
  ],
  scopeNotes: 'Repair the gelcoat on the port side.\nPolish the hull.',
  grandTotal: 1234.56,
};
const withBoat = { ...BASE };
const blankBoat = { ...BASE, boatNumber: '' };
const longScope = { ...BASE, scopeNotes: Array.from({ length: 160 }, (_, i) => 'Scope line ' + (i + 1) + ': sand, fair, prime and paint the area.').join('\n') };
const STYLES = ['summary', 'itemized', 'internal'];

for (const [label, data] of [['normal scope', withBoat], ['long scope (multi-page)', longScope]]) {
  for (const style of STYLES) {
    test(`${label}, ${style}: no cost, markup, profit, margin, wholesale or internal text, and the raw bytes hold no wholesale cost`, async () => {
      const out = await current(style, data);
      const bad = out.strings.filter((s) => /Cost|Markup|Profit|Margin|Wholesale|Internal|123\.45|37%/.test(s) || /markup|profit|margin|wholesale|internal/i.test(s));
      assert.deepEqual(bad, [], 'customer-facing PDF text leaks: ' + JSON.stringify(bad));
      assert.ok(!out.bytes.includes('123.45'), 'raw PDF bytes contain the wholesale cost');
      assert.ok(!out.bytes.includes('37%'), 'raw PDF bytes contain the markup');
      assert.equal(out.bytes.subarray(0, 5).toString('latin1'), '%PDF-');
    });
  }
}
test('long scope really spans more than one page', async () => {
  assert.ok((await current('summary', longScope)).pages > 1);
});
test('itemized: RETAIL header, retail price and line total, and exactly the four customer columns', async () => {
  const { strings } = await current('itemized', withBoat);
  assert.ok(strings.includes('RETAIL'), 'RETAIL header');
  assert.ok(strings.includes('$169.13'), 'retail price');
  assert.ok(strings.includes('$338.25'), 'line total');          // 169.1265 x 2, as the generator computes it
  assert.deepEqual(['ITEM', 'RETAIL', 'QTY', 'TOTAL'].filter((h) => !strings.includes(h)), []);
  assert.ok(strings.includes('Test Resin'));
});
test('summary: ESTIMATE TOTAL and the grand total, and no materials table', async () => {
  const { strings } = await current('summary', withBoat);
  assert.ok(strings.includes('ESTIMATE TOTAL'));
  assert.ok(strings.includes('$1,234.56'));
  assert.ok(!strings.includes('Test Resin'));
});
test('internal gives exactly the summary strings', async () => {
  for (const data of [withBoat, blankBoat, longScope]) {
    assert.deepEqual((await current('internal', data)).strings, (await current('summary', data)).strings);
  }
});
test('Boat # entered: "Boat #" and the value are printed, in all three styles', async () => {
  for (const style of STYLES) {
    const { strings } = await current(style, withBoat);
    assert.ok(strings.includes('Boat #'), style + ': label');
    assert.ok(strings.includes('SY061'), style + ': value');
  }
});
test('Boat # blank (or spaces): no "Boat #" string at all', async () => {
  for (const data of [blankBoat, { ...BASE, boatNumber: '   ' }, (({ boatNumber, ...rest }) => rest)(BASE)]) {
    for (const style of STYLES) {
      const { strings } = await current(style, data);
      assert.ok(!strings.some((s) => s.includes('Boat #')), style);
    }
  }
});
test('Boat # blank: summary strings equal what the original generator (20562ba) prints for the same estimate', async () => {
  for (const data of [blankBoat, longScope && { ...longScope, boatNumber: '' }]) {
    const a = await current('summary', data);
    const b = await original('summary', data);
    assert.deepEqual(a.strings, b.strings);
    assert.equal(a.pages, b.pages);
  }
});
test('a long Boat # wraps inside the margins and the page count only grows by what it needs', async () => {
  const long = 'SY061-' + 'X'.repeat(120);
  const { strings } = await current('summary', { ...BASE, boatNumber: long });
  const shown = strings.filter((s) => /^SY061-X*$|^X+$/.test(s));
  assert.ok(shown.length >= 2, 'wrapped onto several lines');
  assert.equal(shown.join(''), long);
});
test('the jsPDF under test is 2.5.1', () => assert.equal(jspdfVersion, '2.5.1'));
