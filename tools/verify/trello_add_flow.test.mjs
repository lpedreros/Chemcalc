// node --test tools/verify/trello_add_flow.test.mjs
// Reads testing/trello.js and testing/estimate.html: the order of the steps in addToTrello, and that no page code draws a
// PDF in the browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = process.env.CHEMCALC_SITE || join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'testing');
const trelloSrc = readFileSync(join(root, 'trello.js'), 'utf8').replace(/\r\n/g, '\n');
const estimateHtml = readFileSync(join(root, 'estimate.html'), 'utf8');

// A top-level function runs from "function name(" to the first closing brace in column 0
function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name + ' is not defined');
  const end = source.indexOf('\n}\n', start);
  assert.ok(end !== -1, 'no end found for ' + name);
  return source.slice(start, end + 2);
}

test('trello.js has no in-browser PDF capture, and estimate.html loads neither of its libraries', () => {
  for (const name of ['_capturePrintPDF', '_blobToBase64', '_materializePseudoElements', '_flattenFormControls', 'html2canvas', 'jsPDF', 'jspdf']) {
    assert.ok(!trelloSrc.includes(name), name + ' is still in trello.js');
  }
  assert.ok(!/<script[^>]+(html2canvas|jspdf)/i.test(estimateHtml), 'estimate.html still loads a capture library');
});

// addToTrello guards against a
// double press, asks which version (Itemized and Internal only), saves, builds a clean snapshot of the view, asks the estimate-pdf function for
// the PDF, asks the user if that fails, creates the card, and only then attaches.
test('addToTrello (Stage 3 flow) guards, asks, saves, snapshots, requests the PDF, creates the card, then attaches the chosen view', () => {
  const wrapper = extractFunction(trelloSrc, 'addToTrello');
  assert.ok(wrapper.includes('_trelloAddBusy') && wrapper.includes('_addToTrelloRun()') && wrapper.includes('finally'));
  const body = extractFunction(trelloSrc, '_addToTrelloRun');
  const steps = ['_snapView(window.currentPrintStyle)', '_pdfAskView(current)', 'saveCurrentEstimate', '_snapBuild(view, data)', '_pdfRequest(view, snap.html)',
    "confirm('The PDF could not be made (", "action: 'card'", "action: 'attach'", 'estimateFileName(data, _pdfFileLabel(view))'];
  const at = steps.map((s) => { const i = body.indexOf(s); assert.ok(i >= 0, 'missing: ' + s); return i; });
  assert.deepEqual(at, [...at].sort((x, y) => x - y), 'order: popup, save, snapshot, PDF, question, card, attach');
  assert.equal((body.match(/action: 'card'/g) || []).length, 1, 'exactly one place creates a card');
  assert.equal((body.match(/action: 'attach'/g) || []).length, 1, 'exactly one attach, never retried');
});
