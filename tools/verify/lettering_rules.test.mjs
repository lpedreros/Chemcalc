// node --test tools/verify/lettering_rules.test.mjs
// The Edge Functions' copies of the Lettering Creator's rules (rules.ts) against the page's (testing/lettering.js):
// prices they share, limits, ZIP codes, pieces, fonts, colors and choices, and how a typed text is cleaned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from '../../supabase/functions/lettering-file/rules.ts';
import { MAX_PIECES, stockNames } from '../../supabase/functions/lettering-order/handler.ts';

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const source = read('testing/lettering.js');

// the page's data block, from the prices to the last choice, and its text rule
const part = (from, to) => {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'not found in lettering.js: ' + from);
  return source.slice(a, b);
};
const NAMES = ['PRICE', 'LIMIT', 'DRIVE', 'TYPES', 'FONTS', 'SOLID', 'METALLIC', 'PRINT', 'STANDARD', 'EXTRA225', 'LAYER_NAMES', 'LAYERED', 'LAYERED_METAL',
  'CAST_ALL', 'HULLS', 'SIZES', 'DISTS', 'STRENGTHS', 'DIRS', 'MATERIALS', 'FULFILL', 'cleanText'];
const page = new Function(part('  var PRICE = {', '  function byId(') + part('  function cleanText(', '  function covers(') + `return { ${NAMES.join(', ')} };`)();

const swatches = (list) => list.map((c) => [c.code, c.name, c.hex]);

test('both functions hold the same rules.ts', () => {
  assert.equal(read('supabase/functions/lettering-order/rules.ts'), read('supabase/functions/lettering-file/rules.ts'));
});

test('the prices, limits and ZIP codes the functions use are the page\'s', () => {
  for (const [name, value] of Object.entries(R.PRICE)) assert.equal(value, page.PRICE[name], 'PRICE.' + name);
  const { pieces, ...limits } = page.LIMIT;
  assert.deepEqual(R.LIMIT, limits);
  assert.equal(MAX_PIECES, pieces);
  assert.deepEqual(R.DRIVE, page.DRIVE);
  const codes = (R.DRIVE.near + ' ' + R.DRIVE.far).split(' ');
  assert.equal(new Set(codes).size, codes.length, 'each ZIP code once');
  assert.ok(codes.every((z) => /^32\d{3}$/.test(z)));
});

test('the pieces and fonts are the page\'s', () => {
  assert.deepEqual(R.TYPES, page.TYPES.map(({ id, label, min, lines, chars }) => ({ id, label, min, lines, chars })));
  assert.deepEqual(R.FONTS, page.FONTS.map((f) => ({ id: f.id, name: f.name, weight: f.weight, block: f.block, tier: f.tier,
    file: f.file.replace(/woff2$/, 'ttf'), minCap: f.minCap, ranges: f.ranges })));
});

test('the colors and choices are the page\'s', () => {
  for (const name of ['SOLID', 'METALLIC', 'PRINT', 'STANDARD', 'EXTRA225', 'LAYERED', 'LAYERED_METAL', 'CAST_ALL']) {
    assert.deepEqual(R[name], swatches(page[name]), name);
  }
  assert.deepEqual(R.LAYER_NAMES, page.LAYER_NAMES);
  assert.deepEqual(R.HULLS, page.HULLS.map((h) => h.hex));
  for (const name of ['SIZES', 'DISTS', 'STRENGTHS', 'DIRS', 'MATERIALS', 'FULFILL']) assert.deepEqual(R[name], page[name], name);
});

test('a typed text is cleaned as the page cleans it', () => {
  const samples = ['', 'Second Wind', 'a\r\nb\nc', 'tab\there', 'x'.repeat(70), 'fl 1234 ab', 'Ange\u0301lique', 'bell\u0007', '  spaced  ', 'ß ﬁ'];
  for (const type of R.TYPES) {
    for (const s of samples) assert.equal(R.cleanText(type, s), page.cleanText(page.TYPES.find((t) => t.id === type.id), s), type.id + ' ' + JSON.stringify(s));
  }
});

test('the films a color is cut from are those the stock list is read by', () => {
  const names = stockNames(R);
  for (const c of R.CAST_ALL) {
    for (const layered of [false, true]) {
      if (layered && !R.LAYERED.concat(R.LAYERED_METAL).includes(c)) continue;
      assert.ok(names[R.filmOf('cast', c[2], layered)].includes(c[1]), c[1] + (layered ? ' layered' : ''));
    }
  }
  for (const c of R.STANDARD) assert.ok(names[R.filmOf('cal', c[2], false)].includes(c[1]), c[1]);
});
