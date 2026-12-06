// Shared by estimate_pdf_corpus_check.mjs and estimate_pdf_handler.test.mjs (T68).
// Holds (1) loadCorpus: reads the real request bodies the spike runner sent to Cloudflare, and (2) applyContract: a small
// stand-in for what the Stage 3 client must do to a snapshot so that it passes the server's checks (SNAPSHOT_CONTRACT.md).
// The stand-in works on the serialized text with a tolerant mini parser, because Node has no DOM here; the real client
// does the same rules on the live DOM and the CSSOM. It never loosens a server rule: it only deletes or rewrites.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/* ---------- the corpus ---------- */

// folder: jobs_*.json files written by the spike runner ({ label, out, body: { html, pdfOptions } }), or *.html files named <view>_*.html
export function loadCorpus(dir) {
  const items = [];
  for (const f of readdirSync(dir).sort()) {
    if (/^jobs.*\.json$/.test(f)) {
      for (const j of JSON.parse(readFileSync(resolve(dir, f), 'utf8'))) {
        const name = String(j.label || j.out).replace(/^S1b?\s+/, '');
        const view = /Internal/i.test(name) ? 'internal' : /Itemized/i.test(name) ? 'itemized' : 'summary';
        items.push({ name: f.replace(/\.json$/, '') + ':' + name, view, html: j.body.html });
      }
    }
  }
  return items;
}

/* ---------- a tolerant mini DOM over serialized html ---------- */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript']);

export function parse(html) {
  const root = { t: 'root', children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) { top().children.push({ t: 'text', text: html.slice(i) }); break; }
    if (lt > i) top().children.push({ t: 'text', text: html.slice(i, lt) });
    i = lt;
    if (html.startsWith('<!--', i)) { const e = html.indexOf('-->', i + 4); const end = e === -1 ? n : e + 3; top().children.push({ t: 'comment', text: html.slice(i, end) }); i = end; continue; }
    if (html.startsWith('<!', i)) { const e = html.indexOf('>', i); const end = e === -1 ? n : e + 1; top().children.push({ t: 'doctype', text: html.slice(i, end) }); i = end; continue; }
    if (html[i + 1] === '/') {
      const e = html.indexOf('>', i);
      const name = html.slice(i + 2, e).trim().toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].tag === name) { stack.length = k; break; }
      i = e + 1;
      continue;
    }
    if (!/[A-Za-z]/.test(html[i + 1] || '')) { top().children.push({ t: 'text', text: '<' }); i++; continue; }
    let k = i + 1;
    while (k < n && /[A-Za-z0-9-]/.test(html[k])) k++;
    const tag = html.slice(i + 1, k).toLowerCase();
    const attrs = [];
    let selfClose = false;
    for (;;) {
      while (k < n && /\s/.test(html[k])) k++;
      if (html[k] === '>') { k++; break; }
      if (html[k] === '/' && html[k + 1] === '>') { selfClose = true; k += 2; break; }
      if (k >= n) break;
      const s = k;
      while (k < n && !/[\s=>]/.test(html[k]) && !(html[k] === '/' && html[k + 1] === '>')) k++;
      const name = html.slice(s, k);
      let value = null; let quote = '';
      let p = k;
      while (p < n && /\s/.test(html[p])) p++;
      if (html[p] === '=') {
        p++;
        while (p < n && /\s/.test(html[p])) p++;
        if (html[p] === '"' || html[p] === "'") { quote = html[p]; const e = html.indexOf(quote, p + 1); value = html.slice(p + 1, e); k = e + 1; }
        else { const vs = p; while (p < n && !/[\s>]/.test(html[p])) p++; value = html.slice(vs, p); k = p; }
      }
      if (name) attrs.push({ name, value, quote });
      if (k === s) k++;
    }
    const el = { t: 'el', tag, attrs, children: [], selfClose };
    top().children.push(el);
    if (RAW.has(tag) && !selfClose) {
      const close = html.toLowerCase().indexOf('</' + tag, k);
      const e = close === -1 ? n : close;
      if (e > k) el.children.push({ t: 'text', text: html.slice(k, e), raw: true });
      const gt = html.indexOf('>', e);
      i = gt === -1 ? n : gt + 1;
      continue;
    }
    i = k;
    if (!selfClose && !VOID.has(tag)) stack.push(el);
  }
  return root;
}

export function serialize(node) {
  if (node.t === 'text' || node.t === 'comment' || node.t === 'doctype') return node.text;
  if (node.t === 'root') return node.children.map(serialize).join('');
  const attrs = node.attrs.map((a) => (a.value === null ? ' ' + a.name : ` ${a.name}=${a.quote || '"'}${a.value}${a.quote || '"'}`)).join('');
  if (VOID.has(node.tag) && node.children.length === 0) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map(serialize).join('')}</${node.tag}>`;
}

const walk = (node, fn, parent = null) => { for (const c of [...(node.children || [])]) { if (c.t === 'el') { if (fn(c, node) === false) continue; walk(c, fn, node); } } };
const getAttr = (el, name) => el.attrs.find((a) => a.name.toLowerCase() === name)?.value ?? null;
const classes = (el) => (getAttr(el, 'class') || '').toLowerCase().split(/\s+/).filter(Boolean);

/* ---------- the CSS pass (the client does this through the CSSOM; here, on text) ---------- */

const ALLOWED_AT = new Set(['media', 'page', 'keyframes', 'supports']);
function decodeCssEscapes(s) {
  return s.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (m, hex, ch) => (hex ? String.fromCodePoint(parseInt(hex, 16) || 0xFFFD) : ch));
}
function urlOk(inner) {
  const v = inner.trim().replace(/^(["'])(.*)\1$/s, '$2').trim();
  return /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(v) || /^#[A-Za-z0-9_-]+$/.test(v);
}

export function cleanCss(css, stats = {}) {
  const bump = (k) => { stats[k] = (stats[k] || 0) + 1; };
  let s = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  // statements: @import, @charset, @namespace
  s = s.replace(/@(import|charset|namespace)\b[^;]*;/gi, () => { bump('at_statement_removed'); return ''; });
  // blocks: @font-face and any at-rule that is not media/page/keyframes/supports (matched braces)
  let out = ''; let i = 0;
  while (i < s.length) {
    const at = s.indexOf('@', i);
    if (at === -1) { out += s.slice(i); break; }
    const m = /^@([A-Za-z0-9_-]+)/.exec(s.slice(at, at + 40));
    out += s.slice(i, at);
    if (m && !ALLOWED_AT.has(m[1].toLowerCase())) {
      const open = s.indexOf('{', at);
      const semi = s.indexOf(';', at);
      if (open === -1 || (semi !== -1 && semi < open)) { i = semi === -1 ? s.length : semi + 1; bump('at_statement_removed'); continue; }
      let d = 0; let k = open;
      for (; k < s.length; k++) { if (s[k] === '{') d++; else if (s[k] === '}') { d--; if (d === 0) { k++; break; } } }
      bump('at_block_removed:' + m[1].toLowerCase());
      i = k;
      continue;
    }
    out += '@'; i = at + 1;
  }
  s = out;
  // declarations that hold a url() which is not an embedded image or a #fragment are removed; backslash escapes are decoded
  s = s.replace(/([{;]|^)([^{};]*?url\([^;{}]*?\)[^;{}]*)(?=[;}])/gi, (m, pre, decl) => {
    const urls = [...decl.matchAll(/url\(\s*([^)]*?)\s*\)/gi)];
    const allOk = urls.length > 0 && urls.every((u) => urlOk(u[1]));
    if (allOk) return m;
    bump('declaration_with_url_removed');
    return pre;
  });
  if (s.indexOf('\\') !== -1) { const before = (s.match(/\\/g) || []).length; s = decodeCssEscapes(s); stats.backslash_escapes_decoded = (stats.backslash_escapes_decoded || 0) + before; }
  return s;
}

/* ---------- the contract ---------- */

// Stand-in for the Stage 3 client. Returns the cleaned html. `stats` (optional) counts every deletion for SNAPSHOT_CONTRACT.md.
const ZERO_CELL = ['display:table-cell', 'width:0', 'min-width:0', 'max-width:0', 'padding:0', 'border:0', 'font-size:0', 'line-height:0', 'overflow:hidden'].map((d) => d + ' !important').join(';');

export function applyContract(html, view, stats = {}, skip = new Set()) {   // `skip` names a step to leave out (only used to find which step changes a render)
  const bump = (k, by = 1) => { stats[k] = (stats[k] || 0) + by; };
  const doc = parse(html);
  const removeTags = new Set(['script', 'noscript', 'link', 'base', 'template', 'iframe', 'object', 'embed', 'form', 'button']);
  const SVGNAMES = new Set();
  const nonPrint = new Set(['d-print-none', 'd-none', 'modal', 'modal-dialog', 'modal-backdrop', 'help-popover']);
  const drop = (el, parent) => { parent.children = parent.children.filter((c) => c !== el); };
  walk(doc, (el, parent) => {
    const tag = el.tag;
    if (removeTags.has(tag)) { bump('removed <' + tag + '>'); drop(el, parent); return false; }
    if (tag.includes('-') && !SVGNAMES.has(tag)) { bump('removed extension-injected custom element <' + tag + '>'); drop(el, parent); return false; }
    if (tag === 'meta' && !(el.attrs.length === 1 && el.attrs[0].name.toLowerCase() === 'charset')) { bump('removed <meta> (not charset)'); drop(el, parent); return false; }
    // d-none / d-print-none say what the SCREEN does. A node that style.css forces visible in print with !important is REWRITTEN (the token goes);
    // a node the print CSS leaves hidden is DELETED. The real client asks the browser (getComputedStyle under print media); this helper knows the two cases in the corpus:
    //   .print-header-block   (style.css: display:grid !important in @media print, every view)
    //   #customerSummary      (style.css: body.print-summary #customerSummary { display:flex !important }, Summary view only; hidden in Itemized and Internal)
    const shownInPrint = classes(el).includes('print-header-block') || (getAttr(el, 'id') === 'customerSummary' && view === 'summary');
    if (shownInPrint && classes(el).includes('d-none')) {
      const ca = el.attrs.find((a) => a.name.toLowerCase() === 'class');
      ca.value = ca.value.split(/\s+/).filter((c) => c && c.toLowerCase() !== 'd-none').join(' ');
      bump('rewrote a node the print CSS forces visible (.print-header-block, #customerSummary in Summary): removed the d-none token');
    }
    if (classes(el).some((c) => nonPrint.has(c)) || el.attrs.some((a) => a.name.toLowerCase() === 'hidden')) { bump('removed non-print node'); drop(el, parent); return false; }
    // the customer views carry no cost columns at all. The cells are EMPTIED, not deleted and not display:none: style.css keeps the three columns in the table grid at ZERO WIDTH
    // (display:table-cell, width 0) so that the five-column subtotal row still ends in the Line Total column (style.css, "Itemized: the three contractor-only columns").
    // Deleting them moved the grid (measured in Edge: the QA Itemized page went from 4 to 5 pages). Class and children go; the zero-width box is written inline.
    if (!skip.has('costcells') && view !== 'internal' && (tag === 'td' || tag === 'th') && classes(el).some((c) => ['col-cost', 'col-markup', 'col-retail'].includes(c))) {
      bump('emptied a cost/markup/retail table cell (customer views): stays in the grid at zero width, written inline');
      el.children = [];
      el.attrs = el.attrs.filter((a) => ['colspan', 'rowspan'].includes(a.name.toLowerCase())).concat([{ name: 'style', value: ZERO_CELL, quote: '"' }]);
      return false;
    }
    if (tag === 'img') {
      const src = (getAttr(el, 'src') || '').trim();
      if (!/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) { bump('removed <img> (not an embedded raster image)'); drop(el, parent); return false; }
    }
    if (tag === 'style' && !skip.has('css')) { const st = {}; el.children.forEach((c) => { if (c.t === 'text') c.text = cleanCss(c.text, st); }); for (const [k, v] of Object.entries(st)) bump('css: ' + k, v); }
    el.attrs = el.attrs.filter((a) => {
      const nm = a.name.toLowerCase();
      if (nm.startsWith('data-')) { bump('removed data-* attribute'); return false; }
      if (nm.startsWith('on')) { bump('removed on* attribute'); return false; }
      return true;
    });
    for (const a of el.attrs) if (a.name.toLowerCase() === 'style' && a.value) { const st = {}; a.value = cleanCss(a.value.replace(/&quot;/g, '"').replace(/&amp;/g, '&'), st).replace(/&/g, '&amp;').replace(/"/g, '&quot;'); for (const [k, v] of Object.entries(st)) bump('css (style attribute): ' + k, v); }
    return true;
  });
  // attributes outside the server's allowlist are dropped (the list lives in handler.ts; keep this in step with it)
  const GLOBAL = new Set(['class', 'id', 'style', 'lang', 'dir', 'role', 'title', 'aria-hidden', 'aria-label']);
  const PER = { meta: ['charset'], a: ['href'], img: ['src', 'alt', 'width', 'height'], input: ['type', 'value', 'placeholder', 'checked', 'disabled', 'readonly', 'size'], td: ['colspan', 'rowspan', 'scope'], th: ['colspan', 'rowspan', 'scope'], col: ['span'], colgroup: ['span'], textarea: ['rows', 'cols', 'placeholder', 'readonly', 'disabled'], option: ['value', 'selected'] };
  const SVGA = ['viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'transform'];
  for (const t of ['svg', 'g', 'path', 'line', 'circle', 'rect', 'polyline', 'polygon', 'symbol', 'use']) PER[t] = [...SVGA, ...(t === 'svg' ? ['xmlns'] : []), ...(t === 'use' ? ['href'] : [])];
  const ALLOW = (opts) => opts;
  void ALLOW;
  walk(doc, (el) => {
    const allowed = new Set([...GLOBAL, ...(PER[el.tag] || [])]);
    el.attrs = el.attrs.filter((a) => { const ok = allowed.has(a.name.toLowerCase()); if (!ok) bump('removed attribute outside the allowlist: ' + a.name.toLowerCase()); return ok; });
    return true;
  });
  return serialize(doc);
}

// A snapshot "rebuilt from the current page with its scripts, links and onerror left in": the page source itself, given the print body class.
export function dirtySnapshot(cleanHtml, view) {
  const src = readFileSync(new URL('../../testing/estimate.html', import.meta.url), 'utf8');
  return src.replace(/<body([^>]*)>/i, (m, a) => `<body${a.replace(/class="([^"]*)"/, 'class="$1 print-' + view + '"')}>`) + '<img src="x" onerror="alert(1)">';
}
