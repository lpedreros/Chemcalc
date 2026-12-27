/* ============================================================
   draw.mjs: turns a design into true-size cut layers and PDFs. Sizes are inches.

   drawPiece(fontBytes, design) draws one design read by rules.ts and returns its PDF. Cut vinyl: one page per
   layer in the order they are applied. Printed vinyl: one page of layers with the cut line.
   ============================================================ */

import * as C from './lib/clipper2.mjs';
import * as hb from './lib/harfbuzz.mjs';
import { SIZES as OUTLINE, DISTS as DISTANCE, STRENGTHS as STRENGTH, colorName } from './rules.ts';

export const SQUARE = 1, SQUARE_GAP = 0.25, BLEED = 0.062, MAX_PAGE = 200;
const LINE_GAP = 0.35, SIMPLIFY = 0.0007, TOL = 0.0007;
// A long text has many more points, so its curves are followed less closely (at most 0.002 in) to stay quick.
const rough = lines => Math.min(3, Math.max(1, lines.join('').length / 100));

/* ---------- letters ---------- */
const steps = (dd, tol) => Math.min(48, Math.max(1, Math.ceil(Math.sqrt(dd / tol))));
function flatten(d, x0, y0, out, tol) {
  const t = d.match(/[MLQCZ]|-?[\d.]+(?:e-?\d+)?/g) || [];
  let i = 0, ring = null, px = 0, py = 0; const n = () => parseFloat(t[i++]);
  while (i < t.length) {
    const c = t[i++];
    if (c === 'M') { ring = []; px = n(); py = n(); ring.push([px + x0, py + y0]); }
    else if (c === 'L') { px = n(); py = n(); ring.push([px + x0, py + y0]); }
    else if (c === 'Q') { const ax = n(), ay = n(), bx = n(), by = n(); const N = steps(Math.hypot(px - 2 * ax + bx, py - 2 * ay + by) / 4, tol); for (let k = 1; k <= N; k++) { const u = k / N, v = 1 - u; ring.push([v * v * px + 2 * v * u * ax + u * u * bx + x0, v * v * py + 2 * v * u * ay + u * u * by + y0]); } px = bx; py = by; }
    else if (c === 'C') { const ax = n(), ay = n(), bx = n(), by = n(), ex = n(), ey = n(); const N = steps(0.75 * Math.max(Math.hypot(px - 2 * ax + bx, py - 2 * ay + by), Math.hypot(ax - 2 * bx + ex, ay - 2 * by + ey)), tol); for (let k = 1; k <= N; k++) { const u = k / N, v = 1 - u; ring.push([v ** 3 * px + 3 * v * v * u * ax + 3 * v * u * u * bx + u ** 3 * ex + x0, v ** 3 * py + 3 * v * v * u * ay + 3 * v * u * u * by + u ** 3 * ey + y0]); } px = ex; py = ey; }
    else if (c === 'Z') { if (ring && ring.length > 2) out.push(ring); ring = null; }
  }
}
export function bounds(rings) { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const r of rings) for (const p of r) { if (p[0] < a) a = p[0]; if (p[0] > c) c = p[0]; if (p[1] < b) b = p[1]; if (p[1] > d) d = p[1]; } return [a, b, c, d]; }

export function lineRings(hb, font, upem, text, spacing, tol = 0.2) {
  const buf = new hb.Buffer(); buf.addText(text); buf.guessSegmentProperties();
  // with letter spacing the page's canvas joins no letters and picks no alternates
  hb.shape(font, buf, spacing ? ['liga', 'clig', 'calt'].map(tag => new hb.Feature(tag, 0)) : []);
  const info = buf.getGlyphInfos(), pos = buf.getGlyphPositions(), out = []; let x = 0;
  for (let i = 0; i < info.length; i++) { const p = pos[i]; flatten(font.glyphToPath(info[i].codepoint), x + p.xOffset, p.yOffset, out, tol); x += p.xAdvance + spacing * upem; }
  return out;
}

/* ---------- shapes: clipper works in whole numbers ---------- */
let K = 1, tolU = 1;
const NZ = C.FillRule.NonZero;
const toInt = rings => rings.map(r => r.map(p => ({ x: Math.round(p[0] * K), y: Math.round(p[1] * K) })));
const fromInt = paths => paths.map(r => r.map(p => [p.x / K, p.y / K]));
const union = (a, b) => b ? C.union(a, b, NZ) : C.union(a, NZ), minus = (a, b) => C.difference(a, b, NZ), common = (a, b) => C.intersect(a, b, NZ);
const grow = (paths, by) => C.inflatePaths(paths, by * K, C.JoinType.Round, C.EndType.Polygon, 2, Math.max(0.25, tolU * K));
const trim = (paths, by) => { const t = (by || tolU / 2) * K; return paths.map(r => simplify(r.map(p => [p.x, p.y]), t).map(p => ({ x: p[0], y: p[1] }))); };
const outerOnly = paths => union(paths.filter(p => C.area(p) > 0));
const move = (paths, dx, dy) => paths.map(r => r.map(p => ({ x: p.x + Math.round(dx * K), y: p.y + Math.round(dy * K) })));

function simplify(ring, tol) { // Douglas-Peucker on a closed ring
  if (ring.length < 5) return ring; let far = 0, fd = -1; const a = ring[0];
  for (let i = 1; i < ring.length; i++) { const d = (ring[i][0] - a[0]) ** 2 + (ring[i][1] - a[1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const pts = ring.concat([a]), keep = new Uint8Array(pts.length); keep[0] = keep[far] = keep[pts.length - 1] = 1; const st = [[0, far], [far, pts.length - 1]], t2 = tol * tol;
  while (st.length) { const [s, e] = st.pop(); if (e - s < 2) continue; const [x1, y1] = pts[s], [x2, y2] = pts[e], dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy; let m = -1, md = t2;
    for (let i = s + 1; i < e; i++) { const px = pts[i][0] - x1, py = pts[i][1] - y1; const u = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0; const d = (px - u * dx) ** 2 + (py - u * dy) ** 2; if (d > md) { md = d; m = i; } }
    if (m > 0) { keep[m] = 1; st.push([s, m], [m, e]); } }
  const out = []; for (let i = 0; i < pts.length - 1; i++) if (keep[i]) out.push(pts[i]); return out.length > 2 ? out : ring;
}

/* ---------- the design in inches: y runs up, the box starts at 0,0 ---------- */
export function build(hb, font, d) {
  const upem = font.face ? font.face.upem : d.upem, cap = bounds(lineRings(hb, font, d.upem, 'H', 0))[3];
  const s = d.capIn / cap; tolU = TOL * rough(d.lines) / s; const lines = d.lines.map(t => lineRings(hb, font, d.upem, t, d.spacing, tolU)), box = lines.map(r => r.length ? bounds(r) : [0, 0, 0, 0]);
  const widths = box.map(b => b[2] - b[0]), maxW = Math.max(...widths); let y = 0; const letters = [];
  lines.forEach((rings, i) => {
    if (i) y -= -box[i - 1][1] + LINE_GAP * cap + box[i][3];
    const many = lines.length > 1; const left = d.align === 'left' && many ? -maxW / 2 : d.align === 'right' && many ? maxW / 2 - widths[i] : -widths[i] / 2;
    for (const r of rings) letters.push(r.map(p => [p[0] - box[i][0] + left, p[1] + y]));
  });
  const lb = bounds(letters); K = Math.min(1000, 2e8 / Math.max(lb[2] - lb[0], lb[3] - lb[1], 1));
  const base = union(toInt(letters)); let rim = trim(outerOnly(base)), last = 0; const layers = [{ part: 'Letters', color: d.fill, shape: base }]; let total = 0;
  d.outlines.forEach((o, i) => { total += OUTLINE[o.size] * cap; layers.push({ part: 'Outline ' + (i + 1), color: o.color, shape: (rim = trim(outerOnly(grow(rim, total - last)))) }); last = total; });
  const outer = layers[layers.length - 1].shape;
  return { cap, s, layers, outer, lettersW: maxW * s * d.sx };
}
function place(b, d, shapes, frame) { // to inches, moved so the frame starts at 0,0
  const f = bounds(fromInt(frame)), sx = b.s * d.sx, sy = b.s;
  return { w: (f[2] - f[0]) * sx, h: (f[3] - f[1]) * sy, shapes: shapes.map(p => fromInt(p).map(r => r.map(q => [(q[0] - f[0]) * sx, (q[1] - f[1]) * sy]))) };
}
export function cutLayers(b, d) {
  const layers = b.layers.slice();
  if (d.shadow) { const k = DISTANCE[d.shadow.dist] * b.cap; layers.push({ part: 'Shadow', color: d.shadow.color, shape: move(b.outer, d.shadow.dir[1] === 'r' ? k : -k, d.shadow.dir[0] === 'b' ? -k : k) }); }
  const p = place(b, d, layers.map(l => l.shape), layers.flatMap(l => l.shape));
  let out = layers.map((l, i) => ({ part: l.part, color: l.color, rings: p.shapes[i].map(r => simplify(r, SIMPLIFY * rough(d.lines))) }));
  if (d.mirror) out.forEach(l => { l.rings = l.rings.map(r => r.map(q => [p.w - q[0], q[1]])); }); else out = out.reverse();
  return { w: p.w, h: p.h, layers: out }; // in the order they are applied
}

/* ---------- printed piece ---------- */
const erfc = x => { const t = 1 / (1 + 0.5 * x); return t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))); };
function fadeSigmas(o) { const target = 0.5 * erfc(2 / Math.SQRT2); let lo = 0, hi = 2; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; o * 0.5 * erfc(m / Math.SQRT2) > target ? lo = m : hi = m; } return hi; }
// The area past a shape in one direction: from the shape's first edge seen from the other side, out to the limit.
function shade(rings, axis, up, limit, step) {
  const b = bounds(rings), o = 1 - axis, n = Math.max(2, Math.ceil((b[2 + axis] - b[axis]) / step)), w = (b[2 + axis] - b[axis]) / n, edge = new Float64Array(n + 1).fill(up ? Infinity : -Infinity);
  for (const r of rings) for (let i = 0; i < r.length; i++) { let p = r[i], q = r[(i + 1) % r.length]; if (p[axis] > q[axis]) [p, q] = [q, p]; const a = Math.max(0, Math.ceil((p[axis] - b[axis]) / w - 1e-9)), z = Math.min(n, Math.floor((q[axis] - b[axis]) / w + 1e-9)), dd = q[axis] - p[axis];
    for (let k = a; k <= z; k++) { const v = dd > 1e-12 ? p[o] + (q[o] - p[o]) * (b[axis] + k * w - p[axis]) / dd : (up ? Math.min(p[o], q[o]) : Math.max(p[o], q[o])); if (up ? v < edge[k] : v > edge[k]) edge[k] = v; } }
  const out = []; let run = null; const pt = (k, v) => axis ? [v, b[1] + k * w] : [b[0] + k * w, v];
  for (let k = 0; k <= n + 1; k++) { const e = k <= n ? edge[k] : NaN; if (Number.isFinite(e)) (run ||= []).push([k, e]); else if (run) { if (run.length > 1) out.push([...run.map(q => pt(q[0], q[1])), pt(run[run.length - 1][0], limit), pt(run[0][0], limit)]); run = null; } }
  return out;
}
export function printPiece(b, d) {
  const outer = b.outer, cap = b.cap, sh = d.shadow, soft = sh && sh.style === 'soft'; let cut = outer, shadow = null, sigma = 0;
  if (sh) {
    const dist = DISTANCE[sh.dist] * cap, sx = sh.dir[1] === 'r' ? 1 : -1, sy = sh.dir[0] === 'b' ? -1 : 1; shadow = move(outer, sx * dist, sy * dist);
    if (!soft) cut = outerOnly(union(outer, shadow));
    else {
      sigma = 0.05 * cap; const fx = fadeSigmas(STRENGTH[sh.strength]), lo = Math.min(fx, dist / sigma), rho = (fx + lo) / 2, c = (fx - lo) / (2 * Math.SQRT1_2);
      const coarse = 0.02 * sigma, soft1 = trim(outer, coarse), keepTol = tolU; tolU = coarse;
      const fade = move(grow(trim(shadow, coarse), rho * sigma), c * sigma * sx * Math.SQRT1_2, c * sigma * sy * Math.SQRT1_2);
      const o = fromInt(soft1), f = bounds(o), big = 4 * Math.max(f[2] - f[0], f[3] - f[1]), step = cap / 400;
      const beside = shade(o, 0, sy < 0, sy < 0 ? f[1] + big : f[3] - big, step), along = shade(beside, 1, sx < 0, sx > 0 ? f[0] - big : f[2] + big, step);
      const face = rs => trim(toInt(rs).map(p => C.isPositive(p) ? p : p.slice().reverse()), coarse), light = minus(common(face(beside), move(face(along), -sx * dist, 0)), soft1);
      const r = 0.5 * sigma; cut = trim(minus(union(soft1, trim(fade, coarse)), light), coarse); cut = trim(grow(trim(grow(cut, -r), coarse), r), coarse / 2); tolU = keepTol; cut = outerOnly(union(cut, outer));
    }
  }
  const all = b.layers.map(l => l.shape).concat([cut], shadow ? [shadow] : []), p = place(b, d, all, cut), B = BLEED, shift = rs => rs.map(r => r.map(q => [q[0] + B, q[1] + B]));
  const inch = p.shapes.map(shift), n = b.layers.length, k0 = K; K = 20000; tolU = TOL * rough(d.lines); // the bleed is grown in inches
  const outerIn = toInt(inch[n - 1]), cutIn = toInt(inch[n]); inch[n - 1] = fromInt(union(outerIn, minus(grow(outerIn, B), cutIn))); K = k0;
  const tidy = rs => rs.map(r => simplify(r, SIMPLIFY * rough(d.lines)));
  return { w: p.w + 2 * B, h: p.h + 2 * B, cutW: p.w, cutH: p.h, layers: b.layers.map((l, i) => ({ part: l.part, color: l.color, rings: tidy(inch[i]) })).reverse(), cut: tidy(inch[n]), shadow: shadow ? { rings: tidy(inch[n + 1]), soft, sigma: sigma * b.s, sigmaX: sigma * b.s * d.sx, color: sh.color, strength: soft || d.print ? STRENGTH[sh.strength] : 1 } : null };
}

/* ---------- soft shadow picture: one byte of cover per dot ---------- */
export function shadowPicture(p, maxDots = 3e6) {
  const s = p.shadow, dpi = Math.min(150, Math.max(14 / Math.min(s.sigma, s.sigmaX), 20), Math.sqrt(maxDots / (p.w * p.h))), W = Math.ceil(p.w * dpi), H = Math.ceil(p.h * dpi), kx = W / p.w, ky = H / p.h; let a = new Float32Array(W * H);
  const cross = Array.from({ length: H }, () => []);
  for (const r of s.rings) for (let i = 0; i < r.length; i++) { let [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length]; x1 *= kx; x2 *= kx; y1 = H - y1 * ky; y2 = H - y2 * ky; const dir = y1 < y2 ? 1 : -1; if (y1 > y2) [x1, y1, x2, y2] = [x2, y2, x1, y1]; for (let y = Math.max(0, Math.ceil(y1 - 0.5)); y < Math.min(H, y2 - 0.5 + 1e-9) && y + 0.5 < y2; y++) cross[y].push([x1 + (x2 - x1) * (y + 0.5 - y1) / (y2 - y1), dir]); }
  for (let y = 0; y < H; y++) { const c = cross[y].sort((m, n) => m[0] - n[0]); let w = 0; for (let i = 0; i < c.length - 1; i++) { w += c[i][1]; if (w) { const x0 = Math.max(0, Math.round(c[i][0])), x1 = Math.min(W, Math.round(c[i + 1][0])); a.fill(1, y * W + x0, y * W + x1); } } }
  const boxes = sg => { const wl0 = Math.floor(Math.sqrt(12 * sg * sg / 3 + 1)), wl = wl0 % 2 ? wl0 : wl0 - 1, m = Math.round((12 * sg * sg - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4)); return [0, 1, 2].map(i => ((i < m ? wl : wl + 2) - 1) / 2); };
  let t = new Float32Array(W * H);
  for (const r of boxes(s.sigmaX * kx)) { const q = 1 / (2 * r + 1); for (let y = 0; y < H; y++) { let v = 0; const o = y * W; for (let x = 0; x <= Math.min(r, W - 1); x++) v += a[o + x]; for (let x = 0; x < W; x++) { t[o + x] = v * q; if (x + r + 1 < W) v += a[o + x + r + 1]; if (x - r >= 0) v -= a[o + x - r]; } } [a, t] = [t, a]; }
  for (const r of boxes(s.sigma * ky)) { const q = 1 / (2 * r + 1), v = new Float32Array(W); for (let y = 0; y <= Math.min(r, H - 1); y++) for (let x = 0; x < W; x++) v[x] += a[y * W + x]; for (let y = 0; y < H; y++) { const o = y * W, add = (y + r + 1) * W, sub = (y - r) * W, hasA = y + r + 1 < H, hasS = y - r >= 0; for (let x = 0; x < W; x++) { t[o + x] = v[x] * q; if (hasA) v[x] += a[add + x]; if (hasS) v[x] -= a[sub + x]; } } [a, t] = [t, a]; }
  const out = new Uint8Array(W * H); for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(a[i] * 255 * s.strength))); return { W, H, dpi, dots: out };
}

/* ---------- PDF ---------- */
const enc = new TextEncoder(), num = v => (Math.round(v * 1000) / 1000).toString(), rgb = h => [1, 3, 5].map(i => num(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
const draw = rings => rings.map(r => r.map((p, i) => num(p[0] * 72) + ' ' + num(p[1] * 72) + (i ? ' l' : ' m')).join('\n') + '\nh').join('\n');
async function deflate(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); }
const text = s => '<FEFF' + Array.from(s).map(c => { const p = c.codePointAt(0); return p > 0xffff ? '' : p.toString(16).padStart(4, '0').toUpperCase(); }).join('') + '>';
class Pdf {
  constructor() { this.o = []; }
  add(dict, stream) { this.o.push([dict, stream]); return this.o.length; }
  async stream(dict, bytes) { const z = await deflate(typeof bytes === 'string' ? enc.encode(bytes) : bytes); return this.add(`<< ${dict} /Filter /FlateDecode /Length ${z.length} >>`, z); }
  bytes(root, info) { const parts = [enc.encode('%PDF-1.5\n%\u00e2\u00e3\n')], at = []; let len = parts[0].length; const put = b => { parts.push(b); len += b.length; };
    this.o.forEach(([d, s], i) => { at.push(len); put(enc.encode(`${i + 1} 0 obj\n${d}\n`)); if (s) { put(enc.encode('stream\n')); put(s); put(enc.encode('\nendstream\n')); } put(enc.encode('endobj\n')); });
    const x = len; put(enc.encode(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${at.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${x}\n%%EOF\n`));
    const out = new Uint8Array(len); let p = 0; for (const b of parts) { out.set(b, p); p += b.length; } return out; }
}
export async function cutPdf(c, title, names) { // one page per color, in the order they are applied
  const pdf = new Pdf(), pages = pdf.add('') , info = pdf.add(`<< /Title ${text(title)} >>`), pad = c.layers.length > 1 ? SQUARE + SQUARE_GAP : 0, w = c.w + 2 * pad, kids = [], y = (c.h - SQUARE) / 2, h = Math.max(c.h, pad ? SQUARE : 0), lift = (h - c.h) / 2;
  const sq = x => [[x, y + lift], [x + SQUARE, y + lift], [x + SQUARE, y + lift + SQUARE], [x, y + lift + SQUARE]];
  for (const l of c.layers) { const rings = l.rings.map(r => r.map(p => [p[0] + pad, p[1] + lift])).concat(pad ? [sq(0), sq(w - SQUARE)] : []); const s = await pdf.stream('', `${rgb(l.color)} rg\n${draw(rings)}\nf*`); kids.push(pdf.add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${num(w * 72)} ${num(h * 72)}] /Resources << >> /Contents ${s} 0 R >>`)); }
  pdf.o[pages - 1][0] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  const first = pdf.o.length + 2, outline = pdf.add(`<< /Type /Outlines /First ${first} 0 R /Last ${first + kids.length - 1} 0 R /Count ${kids.length} >>`); kids.forEach((k, i) => pdf.add(`<< /Title ${text(`${i + 1} ${names[i]}`)} /Parent ${outline} 0 R /Dest [${k} 0 R /Fit]${i ? ` /Prev ${first + i - 1} 0 R` : ''}${i < kids.length - 1 ? ` /Next ${first + i + 1} 0 R` : ''} >>`));
  return pdf.bytes(pdf.add(`<< /Type /Catalog /Pages ${pages} 0 R /Outlines ${outline} 0 R >>`), info);
}
export async function printPdf(p, title, gradient) {
  const pdf = new Pdf(), pages = pdf.add(''), info = pdf.add(`<< /Title ${text(title)} >>`), ocgs = [], res = [], xo = []; let c = '', extra = '';
  const on = name => { const id = pdf.add(`<< /Type /OCG /Name ${text(name)} >>`); ocgs.push(id); res.push(`/L${ocgs.length} ${id} 0 R`); return `/OC /L${ocgs.length} BDC\n`; };
  if (p.shadow && p.shadow.soft) { const pic = shadowPicture(p), mask = await pdf.stream(`/Type /XObject /Subtype /Image /Width ${pic.W} /Height ${pic.H} /ColorSpace /DeviceGray /BitsPerComponent 8 /Interpolate true`, pic.dots); const [r, g, b] = [1, 3, 5].map(i => p.shadow.color.slice(i, i + 2)); const img = pdf.add(`<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${mask} 0 R /Filter /ASCIIHexDecode /Length 7 >>`, enc.encode(r + g + b + '>')); xo.push(`/S ${img} 0 R`); c += on('Shadow (printed, soft)') + `q ${num(p.w * 72)} 0 0 ${num(p.h * 72)} 0 0 cm /S Do Q\nEMC\n`; p.pic = pic; }
  else if (p.shadow) { extra += ` /ExtGState << /G << /ca ${p.shadow.strength} >> >>`; c += on('Shadow (printed)') + `q /G gs ${rgb(p.shadow.color)} rg\n${draw(p.shadow.rings)}\nf*\nQ\nEMC\n`; }
  for (const l of p.layers) { const hex = l.hex || l.color; c += on(l.part + ' - ' + l.color); if (gradient && l.part === 'Letters') { const b = bounds(l.rings); extra += ` /Shading << /F << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 ${num(b[3] * 72)} 0 ${num(b[1] * 72)}] /Extend [true true] /Function << /FunctionType 2 /Domain [0 1] /C0 [${rgb(gradient[0])}] /C1 [${rgb(gradient[1])}] /N 1 >> >> >>`; c += `q\n${draw(l.rings)}\nW* n /F sh\nQ\nEMC\n`; } else c += `${rgb(hex)} rg\n${draw(l.rings)}\nf*\nEMC\n`; }
  c += on('cut line') + `1 0 1 RG 0.25 w\n${draw(p.cut)}\nS\nEMC\n`;
  const s = await pdf.stream('', c), page = pdf.add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${num(p.w * 72)} ${num(p.h * 72)}] /Resources << /Properties << ${res.join(' ')} >>${xo.length ? ` /XObject << ${xo.join(' ')} >>` : ''}${extra} >> /Contents ${s} 0 R >>`), list = ocgs.map(i => i + ' 0 R').join(' ');
  pdf.o[pages - 1][0] = `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`;
  return pdf.bytes(pdf.add(`<< /Type /Catalog /Pages ${pages} 0 R /OCProperties << /OCGs [${list}] /D << /Order [${list}] /ON [${list}] >> >> >>`), info);
}

/* ---------- one design ---------- */

export function openFont(bytes) {
  const face = new hb.Face(new hb.Blob(bytes), 0);
  return { font: new hb.Font(face), upem: face.upem };
}

// The overall width and height of a design in inches, its capital height inside the limits, and the width of its
// letters alone: the box holds the letters, the outlines, the shadow and the blur of a soft shadow.
export function pieceSize(f, design, lines) {
  const cap = bounds(lineRings(hb, f.font, f.upem, 'H', 0))[3];
  const boxes = lines.map(t => { const r = lineRings(hb, f.font, f.upem, t, design.spacing); return r.length ? bounds(r) : [0, 0, 0, 0]; });
  const wide = Math.max(...boxes.map(b => b[2] - b[0]));
  const tall = boxes.reduce((s, b) => s + b[3] - b[1], 0) + LINE_GAP * cap * (boxes.length - 1);
  const rim = design.outlines.reduce((s, o) => s + OUTLINE[o.size] * cap, 0), sh = design.shadow;
  const dist = sh ? DISTANCE[sh.dist] * cap : 0, blur = sh && sh.style === 'soft' && design.material === 'print' ? 2.5 * 0.05 * cap : 0;
  const past = sh ? dist + blur + Math.max(0, blur - dist) : 0;
  const kW = (wide + 2 * rim + past) / cap, kH = (tall + 2 * rim + past) / cap;
  const capIn = Math.min(Math.max(design.capIn, design.minCap), design.maxH / kH);
  return { capIn, width: kW * capIn * design.sx, height: kH * capIn, letters: wide / cap * capIn * design.sx };
}

const linesOf = design => design.text.split('\n').slice(0, design.type.lines).map(t => t || ' ');

// The size a design comes out at, without making a file.
export function measurePiece(fontBytes, design) {
  const s = pieceSize(openFont(fontBytes), design, linesOf(design));
  return { width: s.width, height: s.height, cap: s.capIn, letters: s.letters };
}

export async function drawPiece(fontBytes, design) {
  const f = openFont(fontBytes), isPrint = design.material === 'print';
  const lines = linesOf(design);
  const size = pieceSize(f, design, lines);
  const spec = {
    capIn: size.capIn, lines, spacing: design.spacing, align: design.align, sx: design.sx, upem: f.upem,
    fill: design.fill, outlines: design.outlines, shadow: design.shadow, mirror: design.mirror, print: isPrint
  };
  const pad = !isPrint && (design.outlines.length || design.shadow) ? 2 * (SQUARE + SQUARE_GAP) : 0;
  // a page holds at most 200 in, the squares of a cut file included
  if (size.width + pad > MAX_PAGE) return { tooWide: true, width: size.width };
  const built = build(hb, f.font, spec), title = lines.join(' ').trim();
  const out = { kind: isPrint ? 'print' : 'cut', capitals: size.capIn, width: size.width, height: size.height };
  if (isPrint) {
    const piece = printPiece(built, spec);
    const named = { ...piece, layers: piece.layers.map(l => ({ ...l, color: colorName(design.material, l.color), hex: l.color })) };
    return { ...out, pageWidth: piece.w, pageHeight: piece.h, pdf: await printPdf(named, title, design.gradient ? [design.fill, design.fill2] : null) };
  }
  const cut = cutLayers(built, spec);
  const names = cut.layers.map(l => l.part + ' - ' + colorName(design.material, l.color));
  return { ...out, pageWidth: cut.w + pad, pageHeight: Math.max(cut.h, pad ? SQUARE : 0), pdf: await cutPdf(cut, title, names) };
}
