// node --test tools/verify/lettering_price.test.mjs
// priceOf (rules.ts) against the lettering page's own compute (testing/lettering.js, run here with text boxes taken from
// the site's font files), and the price the server takes against the price the page showed. Nothing leaves this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as R from '../../supabase/functions/lettering-order/rules.ts';
import * as D from '../../supabase/functions/lettering-file/draw.mjs';
import * as hb from '../../supabase/functions/lettering-file/lib/harfbuzz.mjs';

const at = (p) => fileURLToPath(new URL('../../' + p, import.meta.url));
const source = readFileSync(at('testing/lettering.js'), 'utf8').replace(/\r\n/g, '\n');
const SHOWN = JSON.parse(readFileSync(at('tools/verify/lettering_expected.json'), 'utf8'));
const fontFile = (name) => new Uint8Array(readFileSync(at('testing/vendor/lettering-fonts/' + name)));

/* ---------- the page's compute ---------- */

const part = (from, to) => {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'not found in lettering.js: ' + from);
  return source.slice(a, b);
};
const line = (start) => { const found = source.split('\n').find((l) => l.startsWith(start)); assert.ok(found, start); return found + '\n'; };
const page = new Function('inkBox', part('  var PRICE = {', '  function byId(') + line('  function byId(') + line('  function f2(') + line('  function money(') + line('  function roundPrice(') + `
  var V = { skip: false };
  var fontState = new Proxy({}, { get: function () { return 'loaded'; } });
  function missingChars() { return []; }
  function withoutMissing(font, t) { return t; }
  function badLayers() { return []; }
` + part('  function compute(S) {', '\n  }\n') + `
  }
  return { compute: compute, money: money, PRICE: PRICE };`);

// What the page holds for a design.
const stateOf = (d) => ({
  type: d.type.id, font: d.font.id, material: d.material, fill: d.fill, outlines: d.outlines.map((o) => ({ ...o })),
  shadow: d.shadow ? { on: true, ...d.shadow } : { on: false }, documented: d.documented, texts: { [d.type.id]: d.text },
  spacing: d.spacing, align: d.align, capIn: d.capIn, locked: false, sx: d.sx, qty: d.qty, fulfill: d.fulfill, inside: d.inside,
});
const says = (P, d) => {
  const m = P.compute(stateOf(d));
  return { m, price: m.priceBig, ship: d.fulfill === 'install' ? '' : m.shipCost !== null ? P.money(m.shipCost) : 'Quote' };
};

// The page with its text boxes read from the site's fonts.
const opened = new Map();
const open = (file) => opened.get(file) ?? opened.set(file, D.openFont(fontFile(file))).get(file);
const real = page((font, t, spacing) => {
  const f = open(font.file.replace(/woff2$/, 'ttf')), rings = D.lineRings(hb, f.font, f.upem, t, spacing);
  const [x0, y0, x1, y1] = rings.length ? D.bounds(rings) : [0, 0, 0, 0];
  return { l: -x0, r: x1, a: y1, d: -y0 };
});
const measure = (d) => D.measurePiece(fontFile(d.font.file), d);

/* ---------- the designs ---------- */

const packed = (over = {}) => ({
  v: 1, t: 'name', d: 0, f: 'anton', sp: 0, al: 'center', m: 'cast', c: '#141414', c2: '#141414', fm: 'solid',
  o: [], sh: [0, 'hard', 'br', 'mid', 'medium', '#141414'], hu: '#F3F4F1', cap: 6, sx: 1, lk: 1, q: 1, fu: 'ship', in: 0, x: 'Second Wind', ...over,
});

// A case of lettering_expected.json as a design: a typed width or height sets the capital height.
function designOf(c) {
  const i = c.input, m = i.vinyl.startsWith('Cast') ? 'cast' : i.vinyl.startsWith('Standard') ? 'cal' : 'print';
  const font = R.FONTS.find((f) => f.name === i.font), color = m === 'cal' ? '#111111' : '#141414', sh = i.shadow;
  const type = R.TYPES.find((t) => t.id === i.piece);
  const design = R.readDesign(packed({
    t: i.piece, d: i.documented ? 1 : 0, f: font.id, sp: i.letterSpacing / 100, m, c: color, c2: color,
    o: i.outlines.map((o) => [o.size, o.metallic ? '#C9A43A' : color]), sh: [sh ? 1 : 0, sh ? sh.style : 'hard', 'br', sh ? sh.distance : 'mid', 'medium', color],
    cap: i.capitalsTyped || 6, q: i.sets, fu: i.delivery.startsWith('Ship') ? 'ship' : 'install', x: R.cleanText(type, i.text),
  }));
  assert.ok(design, c.case);
  if (i.widthTyped || i.heightTyped) {
    const unit = D.pieceSize(open(design.font.file), { ...design, capIn: 1, minCap: 0, maxH: 1e9 }, design.text.split('\n'));
    design.capIn = i.widthTyped ? i.widthTyped / unit.width : i.heightTyped / unit.height;
  }
  return design;
}

// Designs drawn from every choice the page has, the same ones on every run.
function furtherDesigns(count) {
  let seed = 20261228;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = (list) => list[Math.floor(next() * list.length)];
  const texts = ['Second Wind', 'FL 1234 AB', 'Reel Therapy II', 'Cocoa Beach, FL', 'Sea', 'My Other Boat Is Longer Than This'];
  const out = [];
  for (let tries = 0; out.length < count && tries < 20000; tries++) {
    const t = pick(['name', 'name', 'port', 'reg', 'other']), m = pick(['cast', 'cast', 'cal', 'print']);
    const type = R.TYPES.find((x) => x.id === t), font = pick(R.FONTS.filter((f) => t !== 'reg' || f.block));
    const solids = (m === 'cal' ? R.STANDARD : R.SOLID).map((c) => c[2]);
    const layered = m === 'cast' ? R.LAYERED.concat(R.LAYERED_METAL).map((c) => c[2]) : solids;
    const rings = Math.floor(next() * 4), shadow = next() < 0.3 ? 1 : 0;
    const base = m === 'cast' && (rings || shadow) ? layered : solids;
    const design = R.readDesign(packed({
      t, m, f: font.id, d: (t === 'name' || t === 'port') && next() < 0.2 ? 1 : 0, sp: Math.round(next() * 10) / 50,
      c: pick(base), c2: pick(base), o: Array.from({ length: rings }, () => [pick(Object.keys(R.SIZES)), pick(base)]),
      sh: [shadow, m === 'print' ? pick(['hard', 'soft']) : 'hard', pick(Object.keys(R.DIRS)), pick(Object.keys(R.DISTS)), 'medium', pick(base)],
      cap: Math.round((0.5 + next() * next() * 24) * 100) / 100, lk: next() < 0.8 ? 1 : 0, sx: Math.round((0.7 + next() * 0.8) * 100) / 100,
      q: next() < 0.5 ? 1 : 1 + Math.floor(next() * 20), fu: pick(['ship', 'ship', 'install']), x: R.cleanText(type, pick(texts)),
    }));
    if (design) out.push(design);
  }
  return out;
}

/* ---------- the tests ---------- */

test('the rates are the page\'s', () => {
  const P = page(() => null).PRICE;
  for (const [name, value] of Object.entries(R.RATES)) assert.deepEqual(value, P[name], name);
});

const same = (design, label) => {
  const shown = says(real, design), size = measure(design);
  for (const [a, b] of [[size.width, shown.m.W], [size.height, shown.m.H], [size.cap, shown.m.cap]]) assert.ok(Math.abs(a - b) < 1e-6, label + ' size');
  assert.deepEqual(R.priceOf(design, size), { price: shown.price, ship: shown.ship }, label);
  return shown;
};

test('priceOf answers the price and shipping of the page\'s compute: every case of lettering_expected.json', () => {
  assert.equal(SHOWN.length, 72);
  for (const c of SHOWN) same(designOf(c), c.case);
});

test('and for 600 further designs of every type, vinyl, font, outline, shadow, metallic, set count and delivery', () => {
  const designs = furtherDesigns(600);
  assert.equal(designs.length, 600);
  const seen = new Set();
  for (const d of designs) {
    const shown = same(d, JSON.stringify(d.packed));
    seen.add(`type ${d.type.id}`); seen.add(`vinyl ${d.material}`); seen.add(`font ${d.font.id}`); seen.add(`outlines ${d.outlines.length}`); seen.add(`${d.fulfill}`);
    if (d.shadow) seen.add('shadow');
    if (shown.m.metalLayers) seen.add('metallic');
    if (d.qty > 1) seen.add('sets');
    seen.add(shown.price === 'Custom quote' ? 'custom' : shown.price.includes(' to ') ? 'range' : d.fulfill === 'install' ? 'package' : 'shipped price');
    if (d.fulfill === 'ship') seen.add('ship ' + shown.ship);
  }
  for (const want of ['type name', 'type port', 'type reg', 'type other', 'vinyl cast', 'vinyl cal', 'vinyl print', 'outlines 0', 'outlines 3', 'shadow', 'metallic', 'sets',
    'ship', 'install', 'custom', 'range', 'package', 'shipped price', 'ship $15', 'ship $25', 'ship Quote', ...R.FONTS.map((f) => 'font ' + f.id)]) assert.ok(seen.has(want), 'never drawn: ' + want);
});

test('and at the edges of every size rule', () => {
  // text boxes chosen here: capitals 100 units high, the text `wide` units wide
  let wide = 100;
  const chosen = page((font, t) => (t === 'H' ? { l: 0, r: 60, a: 100, d: 0 } : { l: 0, r: wide, a: 100, d: 0 }));
  const check = (over, cap, letters) => {
    const d = R.readDesign(packed(over));
    assert.ok(d, JSON.stringify(over));
    d.capIn = cap;
    wide = letters / cap * 100;
    const shown = says(chosen, d);
    const size = { width: shown.m.W, height: shown.m.H, cap: shown.m.cap, letters };
    assert.deepEqual(R.priceOf(d, size), { price: shown.price, ship: shown.ship }, `${JSON.stringify(over)} cap ${cap} wide ${letters}`);
    return shown;
  };
  for (const cap of [14, 14.001, 24, 24.001, 27.9]) check({}, cap, 60);
  for (const letters of [36, 36.001, 48, 48.001]) check({ fu: 'install' }, 8, letters);
  for (const cap of [6, 6.001]) { check({ fu: 'install', t: 'reg', x: 'FL 1234 AB' }, cap, 30); check({ fu: 'install', t: 'port', x: 'Cocoa Beach, FL' }, cap, 30); }
  for (const cap of [0.6, 0.999, 1, 1.001]) for (const m of ['cast', 'cal', 'print']) check({ t: 'other', m, c: m === 'cal' ? '#111111' : '#141414', x: 'Fine print' }, cap, 20);
  for (const letters of [58, 58.001, 120]) check({ m: 'print' }, 10, letters);
});

// What the page showed for each case, measured by the browser.
const shownPrice = (c) => ({ price: c.shows.price, ship: !c.input.delivery.startsWith('Ship') ? '' : /shipping quote/i.test(c.shows.priceLine) ? 'Quote' : (/\+ (\$\d+) shipping/.exec(c.shows.priceLine)?.[1] ?? 'Quote') });

test('the server takes the price and shipping the page showed for every case, from its own measurement', () => {
  let shipped = 0;
  for (const c of SHOWN) {
    const design = designOf(c), shown = shownPrice(c);
    if (design.fulfill !== 'ship' || !/^\$/.test(shown.price)) continue;
    shipped++;
    assert.ok(R.pricedAs(design, measure(design), shown), `${c.case}: ${JSON.stringify(shown)} against ${JSON.stringify(R.priceOf(design, measure(design)))}`);
  }
  assert.ok(shipped >= 30, 'shipped, priced cases: ' + shipped);
});

test('a price or shipping the rules do not give is not taken', () => {
  let tried = 0;
  for (const d of furtherDesigns(600)) {
    if (d.fulfill !== 'ship') continue;
    const size = measure(d), right = R.priceOf(d, size);
    if (!/^\$/.test(right.price) || right.ship === 'Quote') continue;
    const low = R.priceOf(d, { ...size, width: size.width * 0.995, height: size.height * 0.995 }), high = R.priceOf(d, { ...size, width: size.width * 1.005, height: size.height * 1.005 });
    if (low.price !== high.price || low.ship !== high.ship) continue;
    tried++;
    const amount = Number(right.price.replace(/[$,]/g, ''));
    for (const changed of [{ ...right, price: '$' + (amount - 5) }, { ...right, price: '$' + (amount + 5) }, { ...right, price: '$1' }, { ...right, ship: right.ship === '$15' ? '$25' : '$15' }, { ...right, price: 'Custom quote' }]) {
      assert.equal(R.pricedAs(d, size, changed), false, `${JSON.stringify(d.packed)} ${JSON.stringify(changed)}`);
    }
    assert.equal(R.pricedAs(d, size, right), true);
  }
  assert.ok(tried > 100, 'designs tried: ' + tried);
});
