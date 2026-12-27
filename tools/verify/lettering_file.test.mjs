// node --test tools/verify/lettering_file.test.mjs
// The lettering-file Edge Function: its drawing against the approved reference designs and the sizes the page shows,
// the PDFs it writes (read back object by object and path by path), and who may call it. Nothing leaves this computer:
// fetch is a stand-in and the fonts are the files under testing/vendor/lettering-fonts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as R from '../../supabase/functions/lettering-file/rules.ts';
import * as D from '../../supabase/functions/lettering-file/draw.mjs';
import * as H from '../../supabase/functions/lettering-file/handler.ts';
import * as hb from '../../supabase/functions/lettering-file/lib/harfbuzz.mjs';

const at = (p) => fileURLToPath(new URL('../../' + p, import.meta.url));
const fontFile = (name) => new Uint8Array(readFileSync(at('testing/vendor/lettering-fonts/' + name)));
const REF = JSON.parse(readFileSync(at('tools/verify/lettering_cut_reference.json'), 'utf8'));
const SHOWN = JSON.parse(readFileSync(at('tools/verify/lettering_expected.json'), 'utf8'));
const MADE = [];   // every PDF these tests make

export const packed = (over = {}) => ({
  v: 1, t: 'name', d: 0, f: 'anton', sp: 0, al: 'center', m: 'cast', c: '#1B2A4A', c2: '#0072CE', fm: 'solid',
  o: [['medium', '#C9A227']], sh: [0, 'hard', 'br', 'mid', 'medium', '#141414'], hu: '#F3F4F1', cap: 6, sx: 1, lk: 1,
  q: 1, fu: 'ship', in: 0, x: 'Second Wind', ...over,
});

/* ---------- reading a PDF back ---------- */

// Checks every offset and stream length, then returns the pages (size in inches, painted paths) and bookmark titles.
export function readPdf(bytes) {
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.5\n'), 'header');
  assert.ok(text.endsWith('%%EOF\n'), 'end of file');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  const head = /^xref\n0 (\d+)\n/.exec(text.slice(start));
  assert.ok(head, 'startxref points at the xref table');
  const rows = text.slice(start + head[0].length).split('\n').slice(1, Number(head[1]));
  const objects = rows.map((row, i) => {
    const off = Number(row.slice(0, 10));
    assert.ok(text.startsWith(`${i + 1} 0 obj\n`, off), `object ${i + 1} is where the table says`);
    const bodyAt = off + `${i + 1} 0 obj\n`.length, end = text.indexOf('endobj\n', bodyAt);
    const s = text.indexOf('>>\nstream\n', bodyAt);
    if (s < 0 || s > end) return { dict: text.slice(bodyAt, end) };
    const dict = text.slice(bodyAt, s + 2), length = Number(/\/Length (\d+)/.exec(dict)[1]), from = s + '>>\nstream\n'.length;
    assert.ok(text.startsWith('\nendstream\n', from + length), `stream ${i + 1} has the length it states`);
    const raw = Buffer.from(bytes).subarray(from, from + length);
    return { dict, data: /FlateDecode/.test(dict) ? inflateSync(raw) : raw };
  });
  const obj = (n) => objects[Number(n) - 1];
  const title = (hex) => Buffer.from(hex, 'hex').subarray(2).swap16().toString('utf16le');
  const catalog = obj(/\/Root (\d+) 0 R/.exec(text)[1]).dict;
  const kids = /\/Kids \[([^\]]*)\]/.exec(obj(/\/Pages (\d+) 0 R/.exec(catalog)[1]).dict)[1].match(/\d+(?= 0 R)/g);
  const pages = kids.map((k) => {
    const dict = obj(k).dict, [, w, h] = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(dict);
    const layers = [...dict.matchAll(/\/(L\d+) (\d+) 0 R/g)].map((m) => [m[1], title(/\/Name <([0-9A-F]+)>/.exec(obj(m[2]).dict)[1])]);
    const content = obj(/\/Contents (\d+) 0 R/.exec(dict)[1]).data.toString('latin1');
    return { w: Number(w) / 72, h: Number(h) / 72, dict, content, paths: paths(content, Object.fromEntries(layers)) };
  });
  const marks = [...text.matchAll(/<< \/Title <([0-9A-F]+)> \/Parent /g)].map((m) => title(m[1]));
  return { pages, marks, text, objects };
}

// The painted paths of a content stream: its rings in inches, how it is painted, the color and the layer.
function paths(content, layers) {
  const out = []; let rings = [], ring = null, fill = null, stroke = null, layer = null;
  for (const line of content.split('\n')) {
    let m;
    if ((m = /^([\d.-]+) ([\d.-]+) ([ml])$/.exec(line))) { if (m[3] === 'm') rings.push(ring = []); ring.push([m[1] / 72, m[2] / 72]); }
    else if ((m = /([\d.]+) ([\d.]+) ([\d.]+) rg$/.exec(line))) fill = [m[1], m[2], m[3]].join(' ');
    else if ((m = /^([\d.]+) ([\d.]+) ([\d.]+) RG/.exec(line))) stroke = [m[1], m[2], m[3]].join(' ');
    else if ((m = /^\/OC \/(L\d+) BDC$/.exec(line))) layer = layers[m[1]];
    else if (line === 'f*' || line === 'S' || line === 'W* n /F sh') { out.push({ rings, op: line, fill, stroke, layer }); rings = []; }
  }
  return out;
}

const signedArea = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const area = (rings) => Math.abs(rings.reduce((s, r) => s + signedArea(r), 0));
const box = (rings) => D.bounds(rings);
const isSquare = (r) => { const [a, b, c, d] = box([r]); return r.length === 4 && Math.abs(c - a - 1) < 1e-4 && Math.abs(d - b - 1) < 1e-4; };
const near = (got, want, tol, label) => assert.ok(Math.abs(got - want) <= tol, `${label}: ${got} against ${want}`);

const cutSpec = (font, over) => ({ lines: [], spacing: 0, align: 'center', sx: 1, upem: font.upem, fill: '#1B2A4A', outlines: [], shadow: null, mirror: false, print: false, ...over });

/* ---------- the drawing against the approved designs ---------- */

test('the 32 cut reference designs: every layer within 0.002 in and 0.2 percent of area, read from the PDF', async () => {
  assert.equal(REF.cut.length, 32);
  for (const c of REF.cut) {
    const f = D.openFont(fontFile(c.font)), label = `${c.font} ${c.text}`;
    const spec = cutSpec(f, { capIn: 6, lines: [c.text], spacing: c.spacing, outlines: [{ size: 'medium', color: '#FFFFFF' }, { size: 'medium', color: '#C9A227' }] });
    const cut = D.cutLayers(D.build(hb, f.font, spec), spec);
    near(cut.w, c.wide, 0.002, label + ' width'); near(cut.h, c.tall, 0.002, label + ' height');
    const pdf = await D.cutPdf(cut, c.text, cut.layers.map((l) => l.part)); MADE.push(pdf);
    const read = readPdf(pdf);
    assert.deepEqual(read.marks, ['1 Outline 2', '2 Outline 1', '3 Letters'], label + ' order');
    ['Outline 2', 'Outline 1', 'Letters'].forEach((part, i) => {
      const want = c.layers[part], rings = read.pages[i].paths[0].rings.filter((r) => !isSquare(r));
      const [a, b, x, y] = box(rings);
      near(x - a, want.wide, 0.002, `${label} ${part} width`); near(y - b, want.tall, 0.002, `${label} ${part} height`);
      near(area(rings) / want.area, 1, 0.002, `${label} ${part} area`);
    });
  }
});

test('the 12 printed reference designs: cut size, page size and area within 0.002 in and 0.2 percent', async () => {
  assert.equal(REF.print.length, 12);
  for (const c of REF.print) {
    const f = D.openFont(fontFile(c.font)), label = `${c.direction} ${c.distance} ${c.strength}`;
    const spec = cutSpec(f, { capIn: c.capitals, lines: [c.text], print: true, outlines: [{ size: 'medium', color: '#FFFFFF' }, { size: 'medium', color: '#C9A227' }], shadow: { style: 'soft', dir: c.direction, dist: c.distance, strength: c.strength, color: '#141414' } });
    const piece = D.printPiece(D.build(hb, f.font, spec), spec);
    near(piece.cutW, c.cut_wide, 0.002, label + ' width'); near(piece.cutH, c.cut_tall, 0.002, label + ' height');
    near(piece.w, c.page[0], 0.002, label + ' page width'); near(piece.h, c.page[1], 0.002, label + ' page height');
    const pdf = await D.printPdf(piece, c.text, null); MADE.push(pdf);
    const page = readPdf(pdf).pages[0];
    near(page.w, c.page[0], 0.002, label + ' PDF width'); near(page.h, c.page[1], 0.002, label + ' PDF height');
    near(area(page.paths.find((p) => p.layer === 'cut line').rings) / c.cut_area, 1, 0.002, label + ' cut area');
  }
});

test('the sizes the page shows, for every design of lettering_expected.json, within 0.5 percent', () => {
  assert.equal(SHOWN.length, 72);
  for (const c of SHOWN) {
    const i = c.input, m = i.vinyl.startsWith('Cast') ? 'cast' : i.vinyl.startsWith('Standard') ? 'cal' : 'print';
    const font = R.FONTS.find((f) => f.name === i.font), color = m === 'cal' ? '#111111' : '#141414', sh = i.shadow;
    const type = R.TYPES.find((t) => t.id === i.piece);
    const design = R.readDesign(packed({
      t: i.piece, d: i.documented ? 1 : 0, f: font.id, sp: i.letterSpacing / 100, m, c: color, c2: color,
      o: i.outlines.map((o) => [o.size, o.metallic ? '#C9A43A' : color]), sh: [sh ? 1 : 0, sh ? sh.style : 'hard', 'br', sh ? sh.distance : 'mid', 'medium', color],
      cap: i.capitalsTyped || 6, q: i.sets, fu: i.delivery.startsWith('Ship') ? 'ship' : 'install', x: R.cleanText(type, i.text),
    }));
    assert.ok(design, c.case);
    const open = D.openFont(fontFile(font.file)), lines = design.text.split('\n');
    if (i.widthTyped || i.heightTyped) {   // a typed width or height sets the capital height, as the page's boxes do
      const unit = D.pieceSize(open, { ...design, capIn: 1, minCap: 0, maxH: 1e9 }, lines);
      design.capIn = i.widthTyped ? i.widthTyped / unit.width : i.heightTyped / unit.height;
    }
    const size = D.pieceSize(open, design, lines);
    near(size.width / c.shows.widthIn, 1, 0.005, c.case + ' width'); near(size.height / c.shows.heightIn, 1, 0.005, c.case + ' height');
  }
});

/* ---------- the files drawPiece writes ---------- */

const draw = async (over) => { const d = R.readDesign(packed(over)); assert.ok(d, JSON.stringify(over)); const r = await D.drawPiece(fontFile(d.font.file), d); if (r.pdf) MADE.push(r.pdf); return r; };
const squaresOf = (page) => page.paths[0].rings.filter(isSquare).map((r) => box([r]));

test('cut vinyl: one page a color, outermost first and letters last, with the same squares on every page', async () => {
  const r = await draw({ o: [['medium', '#FFFFFF'], ['thick', '#C9A227']], sh: [1, 'hard', 'br', 'mid', 'medium', '#141414'] });
  const read = readPdf(r.pdf);
  assert.equal(r.kind, 'cut');
  assert.deepEqual(read.marks, ['1 Shadow - Black', '2 Outline 2 - Imitation Gold', '3 Outline 1 - White', '4 Letters - Navy']);
  assert.equal(read.pages.length, 4);
  const squares = read.pages.map(squaresOf);
  for (const [i, page] of read.pages.entries()) {
    assert.equal(page.paths.length, 1); assert.equal(page.paths[0].op, 'f*');
    assert.equal(squares[i].length, 2, 'two squares');
    assert.deepEqual(squares[i], squares[0], 'the squares are in the same place on every page');
    near(page.w, read.pages[0].w, 1e-6, 'page width'); near(page.h, read.pages[0].h, 1e-6, 'page height');
  }
  const widest = box(read.pages.flatMap((p) => p.paths[0].rings.filter((ring) => !isSquare(ring))));
  near(widest[0] - squares[0][0][2], 0.25, 0.001, 'gap left of the widest color'); near(squares[0][1][0] - widest[2], 0.25, 0.001, 'gap right of it');
  near(widest[2] - widest[0], r.width, r.width * 0.005, 'the widest color is the design width');
});

test('one color: one page, no squares; inside of a window: mirrored, letters first', async () => {
  const one = readPdf((await draw({ o: [] })).pdf);
  assert.equal(one.pages.length, 1); assert.equal(squaresOf(one.pages[0]).length, 0); assert.deepEqual(one.marks, ['1 Letters - Navy']);
  const out = { t: 'other', x: 'Lot 7', o: [['medium', '#FFFFFF']] };
  const plain = readPdf((await draw(out)).pdf), flip = readPdf((await draw({ ...out, in: 1 })).pdf);
  assert.deepEqual(plain.marks, ['1 Outline 1 - White', '2 Letters - Navy']);
  assert.deepEqual(flip.marks, ['1 Letters - Navy', '2 Outline 1 - White']);
  const letters = (read, i) => read.pages[i].paths[0].rings.filter((r) => !isSquare(r));
  const a = letters(plain, 1), b = letters(flip, 0), w = plain.pages[0].w;
  near(box(b)[0], w - box(a)[2], 0.002, 'mirrored left edge'); near(box(b)[2], w - box(a)[0], 0.002, 'mirrored right edge');
  near(area(b) / area(a), 1, 1e-4, 'same area');
});

test('printed vinyl: one page with the soft shadow, each color and a magenta cut line, never a spot color', async () => {
  const r = await draw({ m: 'print', fm: 'gradient', sh: [1, 'soft', 'br', 'mid', 'dark', '#141414'] });
  const read = readPdf(r.pdf), page = read.pages[0];
  assert.equal(r.kind, 'print'); assert.equal(read.pages.length, 1);
  const names = [...page.dict.matchAll(/\/(L\d+) \d+ 0 R/g)].length;
  assert.equal(names, 4, 'shadow, outline, letters, cut line');
  assert.deepEqual(page.paths.map((p) => p.layer), ['Outline 1 - Imitation Gold', 'Letters - Navy', 'cut line']);
  const line = page.paths.at(-1);
  assert.equal(line.op, 'S'); assert.equal(line.stroke, '1 0 1');
  assert.ok(page.paths.some((p) => p.op === 'W* n /F sh'), 'the letter gradient is kept');
  assert.ok(/\/SMask \d+ 0 R/.test(read.text), 'the soft shadow is a picture with a mask');
  assert.ok(!/Separation|DeviceN/.test(read.text), 'no spot color');
});

test('a design wider than 200 in makes no file', async () => {
  const r = await draw({ x: 'WWWWWWWWWWWWWWWWWWWWWWWWWWWW', cap: 20 });
  assert.equal(r.tooWide, true); assert.equal(r.pdf, undefined); assert.ok(r.width > 190);
});

test('capital letters stay inside the page limits', async () => {
  const low = await draw({ cap: 0.5 }), high = await draw({ x: 'A', o: [], cap: 500 });
  near(low.capitals, 3, 1e-9, 'raised to the smallest');
  near(high.height, 28, 1e-6, 'lowered to the tallest cut piece');
});

test('every PDF made here reads back with each offset and stream length right', () => {
  assert.ok(MADE.length > 50);
  for (const pdf of MADE) readPdf(pdf);
});

/* ---------- the function: who may call it ---------- */

const ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key' };
const USERS = { 'owner-token': { app_metadata: { role: 'owner' } }, 'other-token': { app_metadata: { provider: 'email' }, user_metadata: { role: 'owner' } } };

function world(fontAnswer) {
  const seen = [];
  const fetch = async (url, init = {}) => {
    seen.push(url);
    if (url === 'https://db.test/auth/v1/user') {
      const user = USERS[init.headers.Authorization.slice(7)];
      return user ? Response.json(user) : new Response('{}', { status: 401 });
    }
    const name = url.split('/').pop();
    return fontAnswer ? fontAnswer(url, name) : new Response(fontFile(name));
  };
  return { seen, deps: { env: ENV, fetch, readDesign: R.readDesign, draw: D.drawPiece, measure: D.measurePiece, fonts: new Map() } };
}
const call = (deps, { token = 'service-key', body = { design: packed() }, method = 'POST', origin = 'https://chemcalc.co' } = {}) =>
  H.handle(new Request('https://db.test/functions/v1/lettering-file', { method, headers: { Origin: origin, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: method === 'POST' ? JSON.stringify(body) : undefined }), deps);

test('only the service key and the owner get a file; anyone else gets 401', async () => {
  for (const token of ['service-key', 'owner-token']) {
    const res = await call(world().deps, { token });
    assert.equal(res.status, 200, token);
    assert.equal(res.headers.get('Content-Type'), 'application/pdf'); assert.equal(res.headers.get('X-Piece-Kind'), 'cut'); assert.match(res.headers.get('X-Piece-Size'), /^\d+\.\d\d x \d+\.\d\d$/);
    readPdf(new Uint8Array(await res.arrayBuffer()));
  }
  for (const token of ['', 'other-token', 'anon-key', 'service-ke', 'service-keyx']) {
    const w = world(), res = await call(w.deps, { token });
    assert.equal(res.status, 401, token || 'no token');
    assert.ok(!w.seen.some((u) => u.endsWith('.ttf')), 'nothing is read for a refused caller');
  }
});

test('a list of one to six designs is measured, for the same two callers, and no PDF is made', async () => {
  const designs = [packed(), packed({ t: 'reg', x: 'FL 1234 AB', o: [], cap: 3, q: 2 })];
  const w = world(), res = await call(w.deps, { body: { measure: designs } });
  assert.equal(res.status, 200); assert.equal(res.headers.get('Content-Type'), 'application/json');
  const { sizes } = await res.json();
  assert.equal(sizes.length, 2);
  for (const [i, size] of sizes.entries()) {
    const d = R.readDesign(designs[i]), drawn = await D.drawPiece(fontFile(d.font.file), d);
    near(size.width, drawn.width, 1e-9, 'width'); near(size.height, drawn.height, 1e-9, 'height');
    assert.ok(size.cap > 0 && size.letters > 0 && size.letters <= size.width + 1e-9);
  }
  assert.equal((await call(world().deps, { token: 'other-token', body: { measure: designs } })).status, 401);
  for (const measure of [[], Array(H.MAX_MEASURED + 1).fill(packed()), [packed(), null], 'x', {}]) {
    assert.equal((await call(world().deps, { body: { measure } })).status, 400, JSON.stringify(measure).slice(0, 60));
  }
  assert.equal((await call(world().deps, { body: { measure: Array(H.MAX_MEASURED).fill(packed()) } })).status, 200);
});

test('the three ChemCalc origins are answered, and only POST', async () => {
  for (const origin of ['https://chemcalc.co', 'https://www.chemcalc.co', 'https://testing.chemcalc.co']) {
    const res = await call(world().deps, { method: 'OPTIONS', origin });
    assert.equal(res.status, 204); assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
  }
  assert.equal((await call(world().deps, { method: 'OPTIONS', origin: 'https://example.com' })).headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await call(world().deps, { method: 'GET' })).status, 405);
});

test('a design the page does not offer gets 400, a design too wide 422', async () => {
  for (const design of [null, {}, packed({ x: '' }), packed({ f: 'comic' }), packed({ t: 'reg', f: 'lobster' }), packed({ c: '#123456' }), packed({ x: 'Ω' }), packed({ q: 21 }), packed({ o: [['huge', '#FFFFFF']] }), packed({ c: '#A7C6ED' })]) {
    assert.equal((await call(world().deps, { body: { design } })).status, 400, JSON.stringify(design));
  }
  const res = await call(world().deps, { body: { design: packed({ x: 'WWWWWWWWWWWWWWWWWWWWWWWWWWWW', cap: 20 }) } });
  assert.equal(res.status, 422); assert.equal((await res.json()).error, H.TOO_WIDE);
});

test('fonts come from chemcalc.co first and testing.chemcalc.co second, and only a matching file is used', async () => {
  const first = world();
  assert.equal((await call(first.deps)).status, 200);
  assert.deepEqual(first.seen, ['https://chemcalc.co/vendor/lettering-fonts/anton-400.ttf']);
  await call(first.deps);
  assert.equal(first.seen.length, 1, 'a verified font is kept');
  const second = world((url, name) => (url.startsWith('https://chemcalc.co/') ? new Response('not the font') : new Response(fontFile(name))));
  assert.equal((await call(second.deps)).status, 200);
  assert.deepEqual(second.seen.map((u) => new URL(u).host), ['chemcalc.co', 'testing.chemcalc.co']);
  const none = world(() => new Response('gone', { status: 404 }));
  assert.equal((await call(none.deps)).status, 502);
});

test('the SHA-256 in the code is that of each of the 16 font files', () => {
  assert.deepEqual(Object.keys(H.FONT_SHA256).sort(), R.FONTS.map((f) => f.file).sort());
  for (const f of R.FONTS) assert.equal(createHash('sha256').update(fontFile(f.file)).digest('hex'), H.FONT_SHA256[f.file], f.file);
});
