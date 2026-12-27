/* ============================================================
   lettering-order/handler.ts: request handling for the `lettering-order` Edge Function

   POST, JSON body. Anyone:
     { action: 'order', id, name, email, phone, zip, message, fulfill, skipMeasure, confirmed, checked, pieces }
       checks every field, saves the order (lettering_save_order), answers { number, kind }, then in the background:
       the thank-you to the customer, one PDF per piece from lettering-file, the vinyl, the Trello card, the shop's email.
       A shipped order with every price and `checked` true is priced again from its measured designs. When they give the
       page's figures it is saved as waiting for payment and answered with the Stripe payment page as `pay`, and those
       steps run when it is paid. Otherwise it is an ordinary order, and the card and the shop's email say what differed.
     { action: 'stock' }  which film and color combinations have at least their reorder point left
     { action: 'pay_info' | 'pay' | 'paid' }  the pay page's three questions (payments.ts)
   The owner only (app_metadata.role "owner"):
     { action: 'sync' }                     read the board into the orders, accept price requests that reached an accepted list
     { action: 'move', order, list }        move the card
     { action: 'accept' | 'cancel' | 'retry' | 'remake', order }
     { action: 'resend', order, what: 'thanks' | 'shop' }
     { action: 'price' | 'link' | 'record' | 'check', order }   money (payments.ts)

   Every step records what it did on the order's row, so a step that was cut off is run again by the next call of this
   function and never twice: emails carry an idempotency key, the card is looked for by its title before one is made,
   attachments and comments are added only when the card does not have them, and vinyl is taken off by one database
   function that does it once per order.

   Logs carry an order number, a status or an error name: never a key, token, address, name or message.
   Imports only payments.ts: the file runs unchanged under Node for the tests (fetch, the environment, the clock, the
   background runner and the page's rules are passed in).
   ============================================================ */

import { payments, payComments, paidOf, shipLines, usd, fileLook, finalPrice } from './payments.ts';

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  RESEND_API_KEY: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_TEST_SECRET_KEY?: string;
}

// eslint-disable-next-line
type Any = any;

export interface Deps {
  env: Env;
  fetch: typeof fetch;
  rules: Any;                                   // rules.ts
  background: (work: Promise<unknown>) => void; // keeps the function alive until the work ends
  now?: () => number;
}

export const ALLOWED_ORIGINS = ['https://chemcalc.co', 'https://www.chemcalc.co', 'https://testing.chemcalc.co'];
export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_PIECES = 6;
export const FILE_WAIT_MS = 60000;
export const SHOP_TO = 'leo@thinkandengage.com';
export const SHOP_FROM = 'ChemCalc Orders <chemcalc-results@thinkandengage.com>';
export const THANKS_FROM = 'Think & Engage <chemcalc-results@thinkandengage.com>';
const LEASE_SECONDS = 170;
const RESEND_KEY_HOURS = 23;                    // Resend remembers an idempotency key for 24 hours
const TRELLO_API = 'https://api.trello.com/1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRELLO_ID_RE = /^[A-Za-z0-9]{8,32}$/;
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const MONEY = '\\$\\d{1,3}(?:,\\d{3})*';
const PRICE_RE = new RegExp(`^(?:${MONEY}(?: to ${MONEY})?|Custom quote)$`);
const SIZE_RE = /^(\d{1,3}(?:\.\d{1,2})?) x (\d{1,3}(?:\.\d{1,2})?) in$/;
const CAPITALS_RE = /^\d{1,3}(?:\.\d{1,2})? in$/;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const invalid = () => new HttpError(400, 'Invalid request');
const unavailable = () => new HttpError(503, 'Service unavailable');

/* ---------- small helpers ---------- */

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '7200',
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function reply(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number) => (Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '\u2026' : s);
const nowMs = (d: Deps) => (d.now ? d.now() : Date.now());
const iso = (d: Deps) => new Date(nowMs(d)).toISOString();
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US');
const tenths = (n: number) => String(Math.round(n * 10) / 10);
const amount = (s: string) => Number(s.replace(/[$,]/g, ''));

// "Dec 27, 2026, 2:15 PM" in Florida time.
export function floridaTime(value: string | number): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    .format(new Date(value)).replace(/[\u00a0\u202f]/g, ' ').replace(' at ', ', ');
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function hmacHex(key: string, text: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- the order as posted ---------- */

export interface Piece { design: Any; price: string; ship: string; size: string; capitals: string; words?: Record<string, string> }
export interface Totals { saving: number; shipping: number | null; shipQuote: boolean; measuring: number | null; driving: number | null; travelQuote: boolean; custom: boolean; total: string }

function textField(v: unknown, min: number, max: number): string {
  if (typeof v !== 'string') throw invalid();
  const s = v.trim();
  if (s.length < min || s.length > max || CONTROL_RE.test(s)) throw invalid();
  return s;
}

export function driveOf(R: Any, zip: string): number | null {
  if (!zip) return null;
  if (R.DRIVE.near.split(' ').includes(zip)) return R.PRICE.driveNear;
  if (R.DRIVE.far.split(' ').includes(zip)) return R.PRICE.driveFar;
  return null;
}

export function totalsOf(R: Any, pieces: Piece[], fulfill: string, zip: string, skipMeasure: boolean): Totals {
  const priced = pieces.filter((p) => p.price !== 'Custom quote');
  let low = 0, high = 0;
  for (const p of priced) {
    const [a, b] = p.price.split(' to ');
    low += amount(a);
    high += amount(b ?? a);
  }
  const saving = priced.length > 1 ? R.PRICE.setSaving * (priced.length - 1) : 0;
  low -= saving; high -= saving;
  const custom = priced.length < pieces.length;
  const ship = fulfill === 'ship';
  const shipQuote = ship && pieces.some((p) => p.ship === 'Quote');
  const shipping = ship && !shipQuote && priced.length ? Math.max(...pieces.map((p) => amount(p.ship))) : null;
  const driving = fulfill === 'install' ? driveOf(R, zip) : null;
  const measuring = fulfill === 'install' && driving !== null && !skipMeasure ? R.PRICE.measureVisit : null;
  const travelQuote = fulfill === 'install' && driving === null;
  const extra = (shipping ?? 0) + (measuring ?? 0) + (driving ?? 0);
  low += extra; high += extra;
  let total = 'Custom quote';
  if (priced.length) {
    const more = [custom ? '+ custom quote' : '', shipQuote ? '+ shipping quote' : '', travelQuote ? '+ travel quote' : ''].filter(Boolean);
    total = (low === high ? money(low) : `${money(low)} to ${money(high)}`) + (more.length ? ' ' + more.join(' ') : ' before tax');
  }
  return { saving, shipping, shipQuote, measuring, driving, travelQuote, custom, total };
}

// An order is placed when every piece has a price and the shipping or the travel has one too.
export const kindOf = (t: Totals) => (t.custom || t.shipQuote || t.travelQuote ? 'request' : 'order');

export function validate(R: Any, body: Any): Any {
  const id = typeof body.id === 'string' && UUID_RE.test(body.id) ? body.id.toLowerCase() : null;
  if (!id) throw invalid();
  const name = textField(body.name, 1, 100);
  const email = textField(body.email, 3, 254);
  if (!EMAIL_RE.test(email)) throw invalid();
  const phone = textField(body.phone ?? '', 0, 40);
  const zip = textField(body.zip ?? '', 0, 5);
  if (zip && !/^\d{5}$/.test(zip)) throw invalid();
  const raw = body.message ?? '';
  if (typeof raw !== 'string') throw invalid();
  const message = raw.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  if (message.length > 2000 || CONTROL_RE.test(message.replace(/\n/g, ' '))) throw invalid();
  const fulfill = body.fulfill;
  if (fulfill !== 'ship' && fulfill !== 'install') throw invalid();
  if (fulfill === 'install' && (!phone || !zip)) throw invalid();
  if (!Array.isArray(body.pieces) || body.pieces.length < 1 || body.pieces.length > MAX_PIECES) throw invalid();
  const pieces: Piece[] = body.pieces.map((p: Any) => {
    const design = p && R.readDesign(p.design);
    if (!design || design.fulfill !== fulfill) throw invalid();
    if (typeof p.price !== 'string' || !PRICE_RE.test(p.price)) throw invalid();
    if (typeof p.size !== 'string' || !SIZE_RE.test(p.size) || typeof p.capitals !== 'string' || !CAPITALS_RE.test(p.capitals)) throw invalid();
    const rates = [money(R.PRICE.shippingSmall), money(R.PRICE.shippingLarge), 'Quote'];
    if (fulfill === 'ship' ? !rates.includes(p.ship) : (p.ship ?? '') !== '') throw invalid();
    return { design: design.packed, price: p.price, ship: p.ship ?? '', size: p.size, capitals: p.capitals };
  }).map((piece: Piece) => ({ ...piece, words: wordsOf(R, piece) }));
  const skip = body.skipMeasure === true;
  if (body.skipMeasure !== undefined && typeof body.skipMeasure !== 'boolean') throw invalid();
  let confirmed: string[] | null = null;
  if (skip) {
    if (fulfill !== 'install') throw invalid();
    const sizes = body.confirmed;
    if (!Array.isArray(sizes) || sizes.length !== pieces.length || sizes.some((s: unknown, i: number) => s !== pieces[i].size)) throw invalid();
    confirmed = sizes;
  }
  if (body.checked !== undefined && typeof body.checked !== 'boolean') throw invalid();
  const totals = totalsOf(R, pieces, fulfill, zip, skip);
  return { id, kind: kindOf(totals), name, email, phone, zip, message, fulfill, skip_measure: skip, confirmed_sizes: confirmed, pieces, totals, checked: body.checked === true };
}

/* ---------- the pieces in words ---------- */

const read = (R: Any, p: Piece) => R.readDesign(p.design);
const sizeOf = (p: Piece) => { const m = SIZE_RE.exec(p.size) as RegExpExecArray; return { w: Number(m[1]), h: Number(m[2]) }; };

export function pieceName(R: Any, p: Piece): string {
  const d = read(R, p);
  return oneLine(d.text) || d.type.label;
}

export function fileName(R: Any, p: Piece, number: number, index: number): string {
  const d = read(R, p);
  const base = clip(oneLine(d.text).replace(/[\/\\:*?"<>|\u0000-\u001f\u007f\u2026]/g, ' ').replace(/\s+/g, ' ').trim(), 40).replace(/\u2026$/, '').trim() || d.type.label;
  return `L-${number} ${index + 1} ${base} ${d.material === 'print' ? 'print' : 'cut'}.pdf`;
}

export function designLink(origin: string, packed: unknown): string {
  return `${origin}/lettering.html#d=${toBase64(new TextEncoder().encode(JSON.stringify(packed))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

// The film and color of each layer of a cut design: [{ part, film, color, code, hex }].
function layersOf(R: Any, d: Any): Any[] {
  if (d.material === 'print') return [];
  const hexes: string[] = R.layerColors(d);
  const parts = ['Letters'].concat(d.outlines.map((_: unknown, i: number) => `Outline ${i + 1}`), d.shadow ? ['Shadow'] : []);
  return hexes.map((hex, i) => {
    const found = R.colorsOf(d.material).find((c: string[]) => c[2] === hex);
    return { part: parts[i], hex, film: R.filmOf(d.material, hex, hexes.length > 1), color: R.colorName(d.material, hex), code: found ? found[0] : '' };
  });
}

/* ---------- vinyl ---------- */

export interface Feet { film: number; color: string; feet: number }

// Feet of one color for one piece: (width + 1 in margin + 2.5 in for the squares when there are two or more colors) x
// rows / 12, rounded up to 0.1. Pieces sit side by side across the roll with 0.5 in between.
export function feetFor(width: number, height: number, pieces: number, layered: boolean, rollWidth: number): number {
  const across = Math.max(1, Math.floor((rollWidth - 1 + 0.5) / (height + 0.5) + 1e-9));
  const rows = Math.ceil(pieces / across);
  return Math.ceil((width + 1 + (layered ? 2.5 : 0)) * rows / 12 * 10 - 1e-9) / 10;
}

export function vinylOf(R: Any, pieces: Piece[], colors: Any[]): Feet[] {
  const lines: Feet[] = [];
  for (const p of pieces) {
    const d = read(R, p), layers = layersOf(R, d), { w, h } = sizeOf(p);
    const count = d.qty * (d.type.id === 'reg' ? 2 : 1);
    for (const l of layers) {
      const row = colors.find((c) => Number(c.film) === l.film && c.color === l.color);
      const feet = feetFor(w, h, count, layers.length > 1, row ? Number(row.roll_width) : 30);
      const line = lines.find((x) => x.film === l.film && x.color === l.color);
      if (line) line.feet = Math.round((line.feet + feet) * 10) / 10;
      else lines.push({ film: l.film, color: l.color, feet });
    }
  }
  return lines;
}

// The order's vinyl lines in words: taken off (with what is left), or needed (with what there is).
export function vinylWords(order: Any): string[] {
  return (order.vinyl ?? []).map((v: Any) => {
    const head = `${v.color} (${v.film}): `;
    if (!order.vinyl_taken_at) {
      const have = Number(v.have ?? 0);
      return head + `needs ${tenths(v.feet)} ft, you have ${tenths(Math.max(0, have))} ft. Nothing taken off yet`;
    }
    const left = Number(v.left);
    if (left < 0) return head + `${tenths(v.feet)} ft used, ${tenths(-left)} ft short. Order it before cutting`;
    return head + `${tenths(v.feet)} ft used, ${tenths(left)} ft left` + (left < Number(v.reorder) ? '. Order more' : '');
  });
}

/* ---------- the lines both emails and the card share ---------- */

function moneyLines(order: Any, forCustomer: boolean): string[] {
  const t: Totals = order.totals, out: string[] = [];
  if (t.saving) out.push(`Same order: -${money(t.saving)}`);
  if (order.fulfill === 'ship') {
    if (t.shipQuote) out.push('Shipping and handling: we will quote it');
    else if (t.shipping !== null) out.push(`Shipping and handling: ${money(t.shipping)}`);
  } else if (t.travelQuote) {
    out.push(forCustomer ? 'Travel: we will quote it' : 'Travel: to be quoted');
  } else {
    if (t.measuring !== null) out.push(`Measuring visit: ${money(t.measuring)}, driving included`);
    if (t.driving !== null) out.push(`Driving to install: ${money(t.driving)}`);
  }
  return out;
}

/* ---------- the thank-you to the customer ---------- */

// Anyone can type a stranger's address, so only a first word of letters is used as a name, and lettering is quoted only
// for a boat name, hailing port or registration number made of letters, digits, spaces and & ' - , !
export function greeting(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return /^\p{L}{1,20}$/u.test(first) ? `Hello ${first}.` : 'Hello.';
}
export function shownLettering(type: string, text: string): string {
  const line = oneLine(text);
  return type !== 'other' && /^[\p{L}\p{M}\p{N} &'\u2019,!-]+$/u.test(line) && !/www/i.test(line) ? line : '';
}

export function thanksEmail(R: Any, order: Any): { subject: string; html: string; text: string } {
  const request = order.kind === 'request', installed = order.fulfill === 'install', n = `L-${order.number}`;
  const items: string[] = order.pieces.map((p: Piece) => {
    const d = read(R, p), words = shownLettering(d.type.id, d.text);
    return `${d.type.label}${words ? ': ' + words : ''}, ${p.size}${d.type.id === 'reg' ? ', both sides' : ''}${d.qty > 1 ? `, ${d.qty} sets` : ''}, ${p.price}`;
  });
  const final = finalPrice(order);
  const money_ = final ? [final] : [...moneyLines(order, true), ...(request ? [] : [`Total: ${order.totals.total}`])];
  const paid = order.checked_at ? paidOf(order) : null;
  if (paid) money_.push(paid.tax ? `Paid: ${usd(paid.total)}, tax included.` : `Paid: ${usd(paid.total)}.`);
  const deposit = `Jobs over $${R.PRICE.halfDownOver} need half down to book. The rest is due when it's installed.`;
  const next = paid
    ? ['We check your design before we cut. If something looks off, we contact you first.', 'We cut it, prepare it and ship it with application steps.']
    : request
    ? ['We look at your design and send you a price.', 'Nothing to pay until you approve it.']
    : !installed ? ['We check your design and confirm the price with you.', 'Nothing to pay until then.']
      : order.skip_measure ? ['We confirm the design, the price and the install date with you.', deposit]
        : ['We call you to set up the measuring visit.', 'We confirm the design and the price with you.', deposit];
  const skipped = order.skip_measure
    ? "You chose to skip the measuring visit, so we make your lettering at the sizes above. If they don't fit your boat, making them again is a new order, so please check them one more time."
    : '';
  const spelling = 'P.S. Please read the spelling one more time.'
    + (order.pieces.some((p: Piece) => ['name', 'port'].includes(read(R, p).type.id)) ? " Your boat won't mind a typo, but your dock neighbors will." : '');
  const first = `Thank you for your ${request ? 'request' : 'order'}. This is what we have:`;
  const wrong = `If you see something wrong, reply to this email and tell us your order number, ${n}.`;
  const sign = ['Leo', 'Think & Engage, LLC', 'https://chemcalc.co'];
  const text = [
    greeting(order.name), '', first, '', ...items.map((t, i) => `${i + 1}. ${t}`), '', ...(money_.length ? [...money_, ''] : []),
    'What happens next:', '', ...next.map((t, i) => `${i + 1}. ${t}`), '', ...(skipped ? [skipped, ''] : []), wrong, '',
    'Thank you for your time.', '', ...sign, '', spelling,
  ].join('\n');
  const p = (s: string, extra = '') => `<p style="margin:0 0 14px 0;${extra}">${s}</p>`;
  const list = (rows: string[]) => `<ol style="margin:0 0 14px 0;padding-left:22px;">${rows.map((r) => `<li style="margin-bottom:6px;">${esc(r)}</li>`).join('')}</ol>`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#2c3e50;">
${p(esc(greeting(order.name)))}
${p(esc(first))}
<div style="background:#f8f9fa;padding:16px 16px 4px 16px;border-radius:5px;margin-bottom:20px;">
${list(items)}
${money_.length ? p(money_.map(esc).join('<br>'), 'font-weight:700;') : ''}
</div>
${p('What happens next:')}
${list(next)}
${skipped ? p(esc(skipped)) : ''}
${p(esc(wrong))}
${p('Thank you for your time.')}
${p('Leo<br>Think &amp; Engage, LLC<br><a href="https://chemcalc.co" style="color:#3498db;">https://chemcalc.co</a>')}
<hr style="border:0;border-top:1px solid #eee;margin:30px 0 16px 0;">
${p(esc(spelling), 'font-size:13px;color:#7f8c8d;')}
</div>`;
  return { subject: `Your lettering ${request ? 'request' : 'order'} ${n}`, html, text };
}

/* ---------- the Trello card ---------- */

// Text a customer typed, so that Trello shows it as it is: no formatting, links or mentions.
function fence(s: string): string {
  const runs = s.match(/`+/g) ?? [];
  const ticks = '`'.repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
  return `${ticks}\n${s}\n${ticks}`;
}
// Characters that format nothing after a label on the same line, and the shapes Trello turns into a link.
const AS_TYPED = /^[\p{L}\p{M}\p{N} .,'"\u2018\u2019\u201C\u201D\u2013\u2014\/#&!?()+%$-]*$/u;
const WEB_ADDRESS = /www\.|[\p{L}\p{N}-]{2}\.\p{L}{2}|\.(?:com|net|org)(?!\p{L})|\.\p{L}{2,}\//iu;
function plain(s: string): string {
  if (!s || (AS_TYPED.test(s) && !WEB_ADDRESS.test(s))) return s;
  const ticks = '`'.repeat(Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length)) + 1);
  return `${ticks} ${s} ${ticks}`;
}

export function cardTitle(R: Any, order: Any): string {
  const main = order.pieces.find((p: Piece) => read(R, p).type.id === 'name') ?? order.pieces[0];
  return `${oneLine(order.name)} - ${clip(pieceName(R, main), 80)} - ${order.kind === 'request' ? 'Lettering price request' : 'Lettering'} - L-${order.number}`;
}

// The colors and the material of a piece, in words.
function looksOf(R: Any, p: Piece): { colors: string; material: string } {
  const d = read(R, p), cap = Number(p.capitals.replace(' in', ''));
  const layers = layersOf(R, d), isPrint = d.material === 'print';
  const hexName = (hex: string) => R.colorName(d.material, hex);
  const colors = [d.gradient && isPrint ? `letters gradient, ${hexName(d.fill)} at the top to ${hexName(d.fill2)} at the bottom` : `letters ${hexName(d.fill)}`]
    .concat(d.outlines.map((o: Any, i: number) => `outline ${i + 1} ${hexName(o.color)}, ${o.size}, ${Math.round(R.SIZES[o.size] * cap * 100) / 100} in wide`));
  if (d.shadow) colors.push(`shadow ${hexName(d.shadow.color)}, ${d.shadow.style === 'soft' ? 'smooth' : 'hard edge'}, ${R.DIRS[d.shadow.dir].toLowerCase()}, ${d.shadow.dist} distance`
    + (isPrint ? `, ${d.shadow.strength} strength` : ''));
  const material = R.MATERIALS[d.material] + (layers.length ? ': ' + layers.map((l) => `${l.part.toLowerCase()} ${l.color} on ${l.film} film${l.code.includes('-') ? ` (${l.code})` : ''}`).join(', ') : '');
  return { colors: colors.join('; '), material };
}

// What the owner's page shows of a piece, saved with it: the text, the colors in words and the file's name.
export function wordsOf(R: Any, p: Piece): Record<string, string> {
  const d = read(R, p);
  return { type: d.type.label, text: d.text, ...looksOf(R, p), font: d.font.name,
    file: fileName(R, p, 0, 0).replace(/^L-0 1 /, ''), note: [d.mirror ? 'inside of a window (mirrored)' : '', d.documented ? 'documented vessel' : ''].filter(Boolean).join(', ') };
}

function describePiece(R: Any, order: Any, p: Piece): string[] {
  const d = read(R, p), { w, h } = sizeOf(p);
  const lines = d.text.split('\n').length, { colors, material } = looksOf(R, p);
  const measuring = order.fulfill !== 'install' ? '' : order.skip_measure
    ? `SKIPPED. Customer confirmed ${w} in wide x ${h} in tall on ${floridaTime(order.confirmed_at)}` : 'Visit first';
  return [
    `Description: ${d.type.label.toLowerCase()}, ${lines > 1 ? `${lines} lines` : 'one line'}, ${d.align === 'center' ? 'centered' : 'aligned ' + d.align}`,
    'Text:', fence(d.text),
    `Size: ${w} in wide x ${h} in tall, capital letters ${p.capitals}`,
    `Quantity: ${d.qty} set${d.qty > 1 ? 's' : ''}${d.type.id === 'reg' ? `, ${2 * d.qty} pieces` : ''}`,
    `Colors: ${colors}`,
    `Font: ${d.font.name}${d.spacing ? `, letter spacing ${d.spacing > 0 ? '+' : ''}${Math.round(d.spacing * 100)}` : ''}${d.sx !== 1 ? `, stretched to ${Math.round(d.sx * 100)}% wide` : ''}`,
    `Material and finish: ${material}`,
    `Placement: ${R.FULFILL[order.fulfill]}${d.mirror ? ', inside of a window (mirrored)' : ''}${d.documented ? ', documented vessel' : ''}`,
    `Measuring: ${measuring}`,
    `Price shown on the page: ${p.price}`,
    `Design: ${designLink(order.origin, p.design)}`,
  ];
}

export function cardDescription(R: Any, order: Any): string {
  const t: Totals = order.totals, install = order.fulfill === 'install';
  const measuring = !install ? '' : order.skip_measure ? 'skipped' : t.measuring !== null ? `${money(t.measuring)}, driving included` : 'travel to be quoted';
  const driving = !install ? '' : t.driving !== null ? money(t.driving) : 'travel to be quoted';
  const where = order.ship_to ? shipLines(order.ship_to).map(plain).join(', ') : order.zip ? 'ZIP ' + order.zip : '';
  const out = [
    'CLIENT', `Name: ${plain(order.name)}`, `Phone: ${plain(order.phone)}`, `Email (for quotes): ${/^[A-Za-z0-9.+-]+@/.test(order.email) ? order.email : plain(order.email)}`, '',
    'VESSEL / SITE', `Location: ${where}`, `Measuring visit: ${measuring}`, `Driving to install: ${driving}`, '',
  ];
  order.pieces.forEach((p: Piece, i: number) => out.push(order.pieces.length > 1 ? `JOB ${i + 1} of ${order.pieces.length}` : 'JOB', ...describePiece(R, order, p), ''));
  if (order.checked_at) {
    out.push(`Spelling and sizes confirmed by the customer on ${floridaTime(order.checked_at)}`,
      ...order.pieces.map((p: Piece) => { const d = read(R, p); return `- ${d.type.label}: ${plain(oneLine(d.text))}, ${p.size}`; }), '');
  }
  const final = finalPrice(order);
  out.push('ORDER', ...(final ? [final] : [...moneyLines(order, false), `Total: ${t.total}`]));
  if ((order.totals.look ?? []).length) out.push('Needs a look:', ...order.totals.look);
  const vinyl = vinylWords(order);
  if (vinyl.length) out.push('Vinyl:', ...vinyl);
  out.push('Message from the customer:', order.message ? fence(order.message) : '');
  return clip(out.join('\n'), 16000);
}

// What the card's comments say about the order, keyed by how each begins.
export function commentsFor(order: Any): Array<{ key: string; text: string }> {
  const out: Array<{ key: string; text: string }> = [];
  const what = order.kind === 'request' ? 'Price request' : 'Order';
  const sent = order.thanks?.state === 'sent' ? ' and thank-you sent' : '';
  out.push({ key: `${what} received`, text: `${what} received${sent}, ${floridaTime(order.created_at)}.${sent ? '' : ' The thank-you email has not gone out.'}` });
  for (const f of order.files ?? []) if (f.error) out.push({ key: `Piece ${f.piece} file not made`, text: `Piece ${f.piece} file not made: ${f.error}.` });
  for (const f of order.files ?? []) if (f.look) out.push({ key: `Piece ${f.piece}: the file is`, text: f.look });
  if (order.vinyl_taken_at && order.vinyl?.length) {
    out.push({ key: 'Vinyl taken off', text: `Vinyl taken off, ${floridaTime(order.vinyl_taken_at)}: ${order.vinyl.map((v: Any) => `${v.color} (${v.film}) ${tenths(v.feet)} ft`).join(', ')}.` });
  }
  if (order.accepted_at) out.push({ key: 'Accepted', text: `Accepted, ${floridaTime(order.accepted_at)}.` });
  if (order.cancelled_at) {
    const back = order.vinyl_returned_at && order.vinyl?.length
      ? `Vinyl put back: ${order.vinyl.map((v: Any) => `${v.color} (${v.film}) ${tenths(v.feet)} ft`).join(', ')}.` : 'No vinyl had been taken off.';
    out.push({ key: 'Cancelled', text: `Cancelled, ${floridaTime(order.cancelled_at)}. ${back}` });
  }
  out.push(...payComments(order.payments ?? [], floridaTime));
  return out;
}

/* ---------- the shop's email ---------- */

export function shopEmail(R: Any, order: Any, problems: string[], specs: boolean): { subject: string; html: string; text: string } {
  const n = `L-${order.number}`;
  const names = order.pieces.map((p: Piece) => clip(pieceName(R, p), 60)).join(' + ');
  const paid = paidOf(order), to = shipLines(order.ship_to);
  const subject = clip(`${paid?.test ? 'TEST PAYMENT ' : ''}Lettering ${order.kind === 'request' ? 'price request' : 'order'} ${n}: ${names}, ${order.fulfill}`, 200);
  const who = [order.name, order.email, order.phone, order.zip ? 'ZIP ' + order.zip : ''].filter(Boolean);
  const items = order.pieces.map((p: Piece) => {
    const d = read(R, p);
    return `${d.type.label}: ${oneLine(d.text)}, ${p.size}${d.type.id === 'reg' ? ', both sides' : ''}${d.qty > 1 ? `, ${d.qty} sets` : ''}, ${p.price}`;
  });
  const final = finalPrice(order);
  const sums = [...(final ? [final] : [...moneyLines(order, false), `Total: ${order.totals.total}`]), ...(paid ? [`Paid ${usd(paid.total)} (tax ${usd(paid.tax)})`] : [])];
  const look: string[] = [...(order.totals.look ?? []), ...(order.files ?? []).flatMap((f: Any) => (f.look ? [f.look] : []))];
  const skipped = order.skip_measure ? 'Measuring skipped. Customer confirmed the sizes' : '';
  const vinyl = vinylWords(order);
  const card = order.card_url ? `Trello card with the files: ${order.card_url}` : '';
  const why = specs ? 'The card or a file on it could not be made, so this email carries the files and the specs.' : '';
  const description = specs ? cardDescription(R, order) : '';
  const text = [
    `${order.kind === 'request' ? 'Price request' : 'Order'} ${n}`, '', ...who, '', ...items.map((t: string, i: number) => `${i + 1}. ${t}`), '', ...sums,
    ...(look.length ? ['', 'Needs a look:', ...look] : []),
    ...(to.length ? ['', 'Ship to:', ...to] : []), ...(skipped ? ['', skipped] : []), ...(vinyl.length ? ['', 'Vinyl:', ...vinyl] : []),
    ...(problems.length ? ['', 'Did not work:', ...problems] : []), ...(card ? ['', card] : []), ...(why ? ['', why, '', description] : []),
    '', `Web id: ${order.id.slice(0, 8)}`,
  ].join('\n');
  const block = (title: string, rows: string[]) => `<p style="margin:0 0 4px 0;"><strong>${esc(title)}</strong></p><p style="margin:0 0 14px 0;">${rows.map(esc).join('<br>')}</p>`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#2c3e50;">
<h2 style="margin:0 0 12px 0;">${esc(order.kind === 'request' ? 'Price request' : 'Order')} ${esc(n)}</h2>
${block('Customer', who)}
<ol style="margin:0 0 14px 0;padding-left:22px;">${items.map((t: string) => `<li style="margin-bottom:6px;">${esc(t)}</li>`).join('')}</ol>
${block('Price', sums)}
${look.length ? `<div style="border-left:4px solid #c0392b;padding:0 0 0 12px;">${block('Needs a look', look)}</div>` : ''}
${to.length ? block('Ship to', to) : ''}
${skipped ? `<p style="margin:0 0 14px 0;"><strong>${esc(skipped)}</strong></p>` : ''}
${vinyl.length ? block('Vinyl', vinyl) : ''}
${problems.length ? `<div style="border-left:4px solid #c0392b;padding:0 0 0 12px;">${block('Did not work', problems)}</div>` : ''}
${order.card_url ? `<p style="margin:0 0 14px 0;"><a href="${esc(order.card_url)}" style="color:#3498db;">Open the Trello card</a> (the files are on it)</p>` : ''}
${why ? `<p style="margin:0 0 8px 0;">${esc(why)}</p><pre style="white-space:pre-wrap;font-family:Consolas,monospace;font-size:13px;background:#f8f9fa;padding:12px;">${esc(description)}</pre>` : ''}
<p style="font-size:12px;color:#7f8c8d;">Web id: ${esc(order.id.slice(0, 8))}</p>
</div>`;
  return { subject, html, text };
}

/* ---------- the database (service role) ---------- */

async function rest(d: Deps, path: string, init: RequestInit = {}): Promise<Any> {
  const key = d.env.SUPABASE_SERVICE_ROLE_KEY;
  // Legacy keys are JWTs and go in both headers; the newer sb_secret_ keys are not JWTs and go in apikey only.
  const auth: Record<string, string> = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
  let res: Response;
  try {
    res = await d.fetch(`${d.env.SUPABASE_URL}/rest/v1/${path}`, {
      ...init,
      headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.error('lettering-order: database request failed:', (e as Error).name);
    throw unavailable();
  }
  if (!res.ok) {
    console.error('lettering-order: database status', res.status, path.split('?')[0]);
    throw unavailable();
  }
  const body = await res.text().catch(() => '');
  return body ? JSON.parse(body) : null;
}

const rpc = (d: Deps, fn: string, args: Record<string, unknown>) => rest(d, `rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });

async function loadOrder(d: Deps, id: string): Promise<Any> {
  const rows = await rest(d, `lettering_orders?id=eq.${id}&select=*`);
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

// Writes some columns of an order and keeps the copy in hand the same.
async function save(d: Deps, order: Any, columns: Record<string, unknown>): Promise<void> {
  const change = { ...columns, updated_at: iso(d) };
  await rest(d, `lettering_orders?id=eq.${order.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(change) });
  Object.assign(order, change);
}

/* ---------- Resend ---------- */

// One email with an idempotency key. 'sent', 'failed' (Resend refused it) or 'sending' (no answer, or try again later).
async function sendEmail(d: Deps, key: string, message: Record<string, unknown>): Promise<{ state: string; error?: string }> {
  if (!d.env.RESEND_API_KEY) return { state: 'failed', error: 'email is not set up' };
  let res: Response;
  try {
    res = await d.fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${d.env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    return { state: 'sending', error: 'no answer from Resend' };
  }
  if (res.ok) return { state: 'sent' };
  const name = String((await res.json().catch(() => null) as Any)?.name ?? '');
  if (res.status === 409 && name === 'invalid_idempotent_request') return { state: 'sent' };   // this key already sent an email
  console.error('lettering-order: resend status', res.status);
  if (res.status === 409 || res.status === 429 || res.status >= 500) return { state: 'sending', error: `Resend answered ${res.status}` };
  return { state: 'failed', error: `Resend answered ${res.status}` };
}

// Runs one email step: records that it is going out before it goes, so a cut-off step is seen and sent again with the
// same key; after Resend has forgotten the key it is left for the owner to send by hand.
async function emailStep(d: Deps, order: Any, column: 'thanks' | 'shop', build: () => Record<string, unknown> | Promise<Record<string, unknown>>): Promise<void> {
  const prior = order[column];
  if (prior && prior.state !== 'sending') return;
  if (prior && nowMs(d) - Date.parse(prior.first) > RESEND_KEY_HOURS * 3600000) {
    await save(d, order, { [column]: { ...prior, state: 'unknown', error: 'it is not known whether it went out' } });
    return;
  }
  const first = prior?.first ?? iso(d), again = prior?.again ?? order[column + '_again'] ?? 0;
  const message = await build();
  await save(d, order, { [column]: { state: 'sending', first, again } });
  const done = await sendEmail(d, `lettering-${column}-${order.id}-${again}`, message);
  await save(d, order, { [column]: { ...done, first, again, at: iso(d) } });
}

/* ---------- Trello ---------- */

class TrelloError extends Error {
  status: number;
  constructor(message: string, status = 0) { super(message); this.status = status; }
}

// The settings row and the saved connection it names, or null when there is no settings row.
async function trello(d: Deps): Promise<Any> {
  const rows = await rest(d, 'lettering_settings?select=*&limit=1');
  const s = Array.isArray(rows) ? rows[0] : null;
  if (!s) return null;
  const out = await rpc(d, 'trello_read_credentials', { p_user_id: s.trello_user });
  const c = Array.isArray(out) ? out[0] : out;
  if (!c?.api_key || !c?.token) throw new TrelloError('the saved Trello connection was not found');
  // Text fields go in a form body (application/x-www-form-urlencoded), a file as multipart; the key and token in the address.
  const call = async (method: string, path: string, query: Record<string, string> = {}, form?: FormData | URLSearchParams): Promise<Any> => {
    const url = new URL(TRELLO_API + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    url.searchParams.set('key', c.api_key);
    url.searchParams.set('token', c.token);
    let res: Response;
    try {
      res = await d.fetch(url.toString(), { method, body: form, signal: AbortSignal.timeout(form instanceof FormData ? 30000 : 10000) });
    } catch (e) {
      console.error('lettering-order: trello request failed:', (e as Error).name);
      throw new TrelloError('Trello did not answer');
    }
    if (!res.ok) {
      console.error('lettering-order: trello status', res.status);
      throw new TrelloError(`Trello answered ${res.status}`, res.status);
    }
    return await res.json().catch(() => null);
  };
  return { settings: s, call };
}

const listFor = (s: Any, order: Any) => (order.cancelled_at ? s.list_cancelled : order.kind === 'request' && !order.accepted_at ? s.list_request : s.list_order);

interface PieceFile { piece: number; name: string; bytes?: Uint8Array; error?: string; look?: string }

// Makes the card when the order has none (taking over a card of the same order first), then adds what it lacks: each
// PDF and each comment.
async function ensureCard(d: Deps, t: Any, order: Any, files: PieceFile[] | null): Promise<void> {
  const R = d.rules, { settings: s, call } = t;
  if (!order.card_id) {
    const open = await call('GET', `/boards/${s.board_id}/cards/open`, { fields: 'name,idList,shortUrl' });
    const suffix = ` - L-${order.number}`;
    let card = (Array.isArray(open) ? open : []).find((c: Any) => typeof c.name === 'string' && c.name.endsWith(suffix) && c.name.includes(' - Lettering'));
    if (!card) {
      const fields = new URLSearchParams({ idList: listFor(s, order), name: cardTitle(R, order), desc: cardDescription(R, order), pos: 'top' });
      if (s.label_id) fields.set('idLabels', s.label_id);
      card = await call('POST', '/cards', {}, fields);
    }
    if (!card?.id) throw new TrelloError('Trello did not return the card');
    await save(d, order, { card_id: card.id, card_url: card.shortUrl ?? card.url ?? '', card_list: card.idList ?? listFor(s, order), card_state: 'ok' });
  }
  if (files) {
    const has = (await call('GET', `/cards/${order.card_id}/attachments`, { fields: 'name' }) ?? []).map((a: Any) => a.name);
    for (const f of files) {
      if (!f.bytes || has.includes(f.name)) continue;
      const form = new FormData();
      form.append('file', new Blob([f.bytes as unknown as BlobPart], { type: 'application/pdf' }), f.name);
      form.append('name', f.name);
      form.append('mimeType', 'application/pdf');
      await call('POST', `/cards/${order.card_id}/attachments`, {}, form);
    }
  }
  await ensureComments(d, t, order);
}

async function ensureComments(_d: Deps, t: Any, order: Any): Promise<void> {
  if (!order.card_id) return;
  const actions = await t.call('GET', `/cards/${order.card_id}/actions`, { filter: 'commentCard', limit: '100' });
  const texts: string[] = (Array.isArray(actions) ? actions : []).map((a: Any) => String(a?.data?.text ?? ''));
  for (const c of commentsFor(order)) {
    if (texts.some((x) => x.startsWith(c.key))) continue;
    await t.call('POST', `/cards/${order.card_id}/actions/comments`, {}, new URLSearchParams({ text: c.text }));
  }
}

/* ---------- the steps after an order is saved ---------- */

// One piece's PDF from lettering-file, or the reason there is none.
async function pieceFile(d: Deps, order: Any, p: Piece, i: number): Promise<PieceFile> {
  const out: PieceFile = { piece: i + 1, name: fileName(d.rules, p, order.number, i) };
  try {
    const res = await d.fetch(`${d.env.SUPABASE_URL}/functions/v1/lettering-file`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${d.env.SUPABASE_SERVICE_ROLE_KEY}`, apikey: d.env.SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ design: p.design }),
      signal: AbortSignal.timeout(FILE_WAIT_MS),
    });
    if (!res.ok) {
      const said = (await res.json().catch(() => null) as Any)?.error;
      return { ...out, error: typeof said === 'string' ? said : `the file service answered ${res.status}` };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') return { ...out, error: 'the file service did not send a PDF' };
    const look = fileLook(d.rules, p.size, i + 1, res.headers.get('X-Piece-Size'));
    return { ...out, bytes, ...(look ? { look } : {}) };
  } catch (e) {
    const name = (e as Error).name;
    return { ...out, error: name === 'TimeoutError' || name === 'AbortError' ? 'no file within 60 seconds' : 'the file service did not answer' };
  }
}

// The vinyl of a placed order comes off once; a price request only records what it needs.
async function vinylStep(d: Deps, order: Any): Promise<void> {
  if (order.vinyl_taken_at || order.cancelled_at) return;
  const colors = await rest(d, 'lettering_colors?select=film,color,roll_width,feet_left,reorder_point');
  const lines = vinylOf(d.rules, order.pieces, colors ?? []);
  if (order.kind === 'order' || order.accepted_at) {
    const taken = await rpc(d, 'lettering_take_vinyl', { p_order: order.id, p_lines: lines });
    Object.assign(order, { vinyl: taken.lines, vinyl_taken_at: taken.taken_at });
    return;
  }
  const have = (l: Feet) => Number((colors ?? []).find((c: Any) => Number(c.film) === l.film && c.color === l.color)?.feet_left ?? 0);
  await save(d, order, { vinyl: lines.map((l) => ({ ...l, have: have(l) })) });
}

const sendThanks = (d: Deps, order: Any) => emailStep(d, order, 'thanks', () => {
  const mail = thanksEmail(d.rules, order);
  return { from: THANKS_FROM, to: [order.email], reply_to: SHOP_TO, subject: mail.subject, html: mail.html, text: mail.text };
});

const emailsSettled = (order: Any) => [order.thanks, order.shop].every((e) => e && e.state !== 'sending');

// Runs whatever the order still lacks. Only one worker holds an order at a time.
export async function processOrder(d: Deps, id: string, fresh = false): Promise<void> {
  if (!(await rpc(d, 'lettering_claim', { p_order: id, p_seconds: LEASE_SECONDS }))) return;
  const order = await loadOrder(d, id);
  if (!order) return;
  if (order.waiting) return save(d, order, { work_until: 'infinity' });   // nothing happens until it is paid
  const R = d.rules;
  try {
    await PAY.withPayments(d, order);
    if (!order.cancelled_at) await sendThanks(d, order);
    if (fresh) await syncBoard(d).catch((e) => console.error('lettering-order: board not read:', (e as Error).name));

    let t: Any = null, cardProblem = '';
    try {
      t = await trello(d);
      if (!t) cardProblem = 'there are no Trello settings';
    } catch (e) {
      cardProblem = (e as Error).message;
    }
    const gone = order.card_state === 'missing' || order.card_state === 'closed';
    const wantCard = !!t && !gone && !order.card_done;
    const wantShop = !order.shop || order.shop.state === 'sending';
    let files: PieceFile[] | null = null;
    if (wantCard || wantShop) {
      files = await Promise.all(order.pieces.map((p: Piece, i: number) => pieceFile(d, order, p, i)));
      await save(d, order, { files: (files as PieceFile[]).map((f) => ({ piece: f.piece, name: f.name, error: f.error ?? null, ...(f.look ? { look: f.look } : {}) })) });
    }
    await vinylStep(d, order);
    if (wantCard) {
      try {
        await ensureCard(d, t, order, files);
        await save(d, order, { card_done: true, card_error: null });
      } catch (e) {
        if (!(e instanceof TrelloError)) throw e;
        cardProblem = e.message;
        await save(d, order, { card_error: cardProblem });
      }
    } else if (cardProblem) {
      await save(d, order, { card_error: cardProblem });
    }
    if (wantShop) {
      const failed = (files ?? []).filter((f) => f.error).map((f) => `Piece ${f.piece} file not made: ${f.error}`);
      const problems = failed.slice();
      if (order.thanks && order.thanks.state !== 'sent') problems.push(`Thank-you email to the customer not sent: ${order.thanks.error ?? 'unknown'}`);
      const carry = !order.card_done;
      if (carry && cardProblem) problems.push(`Trello card not complete: ${cardProblem}`);
      await emailStep(d, order, 'shop', () => {
        const mail = shopEmail(R, order, problems, carry);
        const message: Record<string, unknown> = { from: SHOP_FROM, to: [SHOP_TO], reply_to: order.email, subject: mail.subject, html: mail.html, text: mail.text };
        if (carry) message.attachments = (files ?? []).filter((f) => f.bytes).map((f) => ({ filename: f.name, content: toBase64(f.bytes as Uint8Array) }));
        return message;
      });
    }
    const cardSettled = order.card_done || gone || (!t && cardProblem === 'there are no Trello settings');
    const done = !!order.cancelled_at || (emailsSettled(order) && !!cardSettled);
    await save(d, order, { done_at: done ? iso(d) : null, work_until: null });
  } catch (e) {
    console.error('lettering-order: L-' + order.number + ' step failed:', (e as Error).name);
  }
}

// Picks up orders whose steps were cut off or did not finish, the longest untouched first.
async function resume(d: Deps, except = ''): Promise<void> {
  const rows = await rest(d, `lettering_orders?select=id&done_at=is.null&or=(work_until.is.null,work_until.lt.${encodeURIComponent(iso(d))})&order=updated_at.asc&limit=3`);
  for (const row of rows ?? []) if (row.id !== except) await processOrder(d, row.id);
}

const quietly = (work: Promise<unknown>) => work.catch((e) => console.error('lettering-order: background step failed:', (e as Error).name));

/* ---------- the board ---------- */

async function acceptOrder(d: Deps, order: Any): Promise<void> {
  if (order.accepted_at || order.cancelled_at || order.kind !== 'request') return;
  await save(d, order, { accepted_at: iso(d) });
  await vinylStep(d, order);
}

// Reads the board into the orders: each card's list, a deleted or closed card, and price requests that reached an
// accepted list. Answers what the owner's page shows.
export async function syncBoard(d: Deps): Promise<Any> {
  const t = await trello(d);
  if (!t) return { ok: false, error: 'There are no Trello settings yet, so no cards are made.' };
  const { settings: s, call } = t;
  const lists = (await call('GET', `/boards/${s.board_id}/lists`, { filter: 'open', fields: 'name,pos' }) ?? [])
    .sort((a: Any, b: Any) => a.pos - b.pos).map((l: Any) => ({ id: l.id, name: l.name }));
  const cards = await call('GET', `/boards/${s.board_id}/cards/all`, { fields: 'idList,closed' }) ?? [];
  const byId = new Map<string, Any>(cards.map((c: Any) => [c.id, c]));
  const orders = await rest(d, 'lettering_orders?select=*&card_id=not.is.null&order=number.desc&limit=500') ?? [];
  for (const order of orders) {
    const c = byId.get(order.card_id);
    const state = !c ? 'missing' : c.closed ? 'closed' : 'ok';
    const list = c ? c.idList : order.card_list;
    if (state !== order.card_state || list !== order.card_list) await save(d, order, { card_state: state, card_list: list });
    if (state === 'ok' && (s.accepted_lists ?? []).includes(list) && order.kind === 'request' && !order.accepted_at && !order.cancelled_at) {
      await acceptOrder(d, order);
      await ensureComments(d, t, order);
    }
  }
  return { ok: true, lists, accepted: s.accepted_lists ?? [], cancelled: s.list_cancelled };
}

const PAY = payments({
  fail: (status, message) => new HttpError(status, message),
  rest, rpc, loadOrder, save, sendEmail, trello, accept: acceptOrder, comments: ensureComments, process: processOrder, nowMs, greeting, floridaTime, plain,
  shopTo: SHOP_TO, shopFrom: SHOP_FROM, customerFrom: THANKS_FROM,
});

/* ---------- the owner ---------- */

async function requireOwner(d: Deps, req: Request): Promise<void> {
  const token = /^Bearer\s+([A-Za-z0-9._~+\/=-]{8,4096})$/.exec(req.headers.get('Authorization') ?? '')?.[1];
  if (!token) throw new HttpError(401, 'Sign in required');
  let res: Response;
  try {
    res = await d.fetch(`${d.env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: d.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  } catch (e) {
    console.error('lettering-order: sign-in check failed:', (e as Error).name);
    throw unavailable();
  }
  const user = res.ok ? await res.json().catch(() => null) as Any : null;
  if (user?.app_metadata?.role !== 'owner') throw new HttpError(401, 'This is for the shop owner.');
}

// The color names each film comes in, as the pieces use them.
export function stockNames(R: Any): Record<string, string[]> {
  return {
    220: R.CAST_ALL.filter((c: string[]) => c[0].startsWith('220')).map((c: string[]) => c[1]),
    225: R.LAYERED.concat(R.LAYERED_METAL).map((c: string[]) => c[1]).filter((n: string) => n !== 'Navy'),
    651: R.STANDARD.map((c: string[]) => c[1]),
  };
}

async function ownerAction(d: Deps, body: Any): Promise<Any> {
  if (body.action === 'sync') {
    let board: Any;
    try {
      board = await syncBoard(d);
    } catch (e) {
      board = { ok: false, error: e instanceof TrelloError ? e.message : 'The board could not be read.' };
    }
    await quietly(PAY.sync(d));
    d.background(quietly(resume(d)));
    return { board, colors: stockNames(d.rules), half_down_over: d.rules.PRICE.halfDownOver };
  }
  if (typeof body.order !== 'string' || !UUID_RE.test(body.order)) throw invalid();
  const order = await loadOrder(d, body.order.toLowerCase());
  if (!order) throw new HttpError(404, 'That order is not there any more.');
  if (['price', 'link', 'record', 'check'].includes(body.action)) return PAY.ownerAction(d, order, body);
  if (order.waiting && ['retry', 'remake', 'resend', 'move', 'accept'].includes(body.action)) throw new HttpError(409, 'This order is not paid yet.');
  if (body.action === 'retry' || body.action === 'remake') {
    if (body.action === 'remake') await save(d, order, { card_id: null, card_url: null, card_list: null, card_state: null, card_done: false });
    const missing = (order.files ?? []).some((f: Any) => f.error);
    await save(d, order, { done_at: null, work_until: null, card_error: null, ...(missing ? { card_done: false } : {}) });
    await processOrder(d, order.id);
    const after = await loadOrder(d, order.id);
    return { ok: !after.card_error, error: after.card_error ? `Not on the board yet: ${after.card_error}.` : null };
  }
  if (body.action === 'resend') {
    const column = body.what === 'thanks' || body.what === 'shop' ? body.what as 'thanks' | 'shop' : null;
    if (!column) throw invalid();
    const again = (order[column]?.again ?? 0) + 1;
    await save(d, order, { [column]: null, [column + '_again']: again, done_at: null, work_until: null });
    if (column === 'thanks') await sendThanks(d, await PAY.withPayments(d, order));
    await processOrder(d, order.id);
    const after = await loadOrder(d, order.id);
    return { ok: after[column]?.state === 'sent', error: after[column]?.state === 'sent' ? null : `The email was not sent: ${after[column]?.error ?? 'unknown'}.` };
  }

  let t: Any = null, trouble = '';
  try {
    t = await trello(d);
  } catch (e) {
    trouble = (e as Error).message;
  }
  const moveCard = async (list: string) => {
    if (!order.card_id || order.card_state === 'missing') return;
    if (!t) { trouble = trouble || 'there are no Trello settings'; return; }
    try {
      await t.call('PUT', `/cards/${order.card_id}`, { idList: list });
      await save(d, order, { card_list: list });
    } catch (e) {
      trouble = (e as Error).message;
    }
  };
  const comment = async () => {
    if (!t || !order.card_id || order.card_state === 'missing') return;
    await ensureComments(d, t, order).catch((e) => { trouble = trouble || (e as Error).message; });
  };

  if (body.action === 'move') {
    if (typeof body.list !== 'string' || !TRELLO_ID_RE.test(body.list)) throw invalid();
    await moveCard(body.list);
    if (trouble) throw new HttpError(502, `The card was not moved: ${trouble}.`);
    if (t && (t.settings.accepted_lists ?? []).includes(body.list)) { await acceptOrder(d, order); await comment(); }
    return { ok: true };
  }
  if (body.action === 'accept') {
    if (order.cancelled_at) throw new HttpError(409, 'This order is cancelled.');
    await acceptOrder(d, order);
    if (t) await moveCard(t.settings.list_order);
    await comment();
    return { ok: true, error: trouble ? `Accepted and the vinyl taken off, but the card was not moved: ${trouble}.` : null };
  }
  if (body.action === 'cancel') {
    if (!order.cancelled_at) {
      const back = await rpc(d, 'lettering_cancel_order', { p_order: order.id });
      Object.assign(order, { cancelled_at: back.cancelled_at, vinyl_returned_at: back.returned_at });
    }
    let open = '';
    if (order.pay_token) {
      await PAY.expireOpen(d, order.id).catch(() => { open = 'The open payment page could not be closed. A payment made on it will be marked for a refund.'; });
    }
    if (t) await moveCard(t.settings.list_cancelled);
    await comment();
    const error = [trouble ? `Cancelled, but the card was not updated: ${trouble}.` : '', open].filter(Boolean).join(' ');
    return { ok: true, error: error || null };
  }
  throw invalid();
}

/* ---------- the request ---------- */

export async function handle(req: Request, d: Deps): Promise<Response> {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' }, cors);
  try {
    if (!d.env.SUPABASE_URL || !d.env.SUPABASE_SERVICE_ROLE_KEY) throw unavailable();
    const origin = req.headers.get('Origin') ?? '';
    let body: Any;
    try {
      const raw = await req.text();
      if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) throw invalid();
      body = JSON.parse(raw);
    } catch {
      throw invalid();
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid();

    if (body.action === 'stock') {
      // network address codes are kept for 30 days; older ones are cleared whenever the page asks for stock
      const old = encodeURIComponent(new Date(nowMs(d) - 30 * 86400000).toISOString());
      d.background(quietly(rest(d, `lettering_orders?ip_hash=not.is.null&created_at=lt.${old}`, { method: 'PATCH', body: JSON.stringify({ ip_hash: null }) })));
      const colors = await rest(d, 'lettering_colors?select=film,color,feet_left,reorder_point') ?? [];
      const rolls = await rest(d, 'lettering_stock_changes?select=id&kind=eq.roll&limit=1') ?? [];
      const inStock = colors.filter((c: Any) => Number(c.feet_left) > 0 && Number(c.feet_left) >= Number(c.reorder_point)).map((c: Any) => ({ film: Number(c.film), color: c.color }));
      return reply(200, { rolls: rolls.length > 0, in_stock: inStock }, cors);
    }
    if (body.action === 'pay_info' || body.action === 'pay' || body.action === 'paid') return reply(200, await PAY.publicAction(d, body), cors);
    if (body.action !== 'order') {
      await requireOwner(d, req);
      return reply(200, await ownerAction(d, body), cors);
    }

    const order = validate(d.rules, body);
    order.origin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
    if (order.skip_measure) order.confirmed_at = iso(d);
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    order.ip_hash = ip ? await hmacHex(d.env.SUPABASE_SERVICE_ROLE_KEY, ip) : null;
    const ticked = order.checked && order.kind === 'order' && order.fulfill === 'ship';
    if (ticked) await PAY.price(d, order);
    const saved = await rpc(d, 'lettering_save_order', { p_order: order });
    if (saved?.result === 'limit') throw new HttpError(429, 'Too many requests');
    if (saved?.result !== 'new' && saved?.result !== 'same') throw unavailable();
    if (saved.result === 'new' && !order.waiting) d.background(quietly(processOrder(d, order.id, true).then(() => resume(d, order.id))));
    else d.background(quietly(resume(d)));
    // the same order sent again is answered by what is saved of it, whatever this time's measuring said
    return reply(200, ticked ? await PAY.answer(d, saved, order.id) : { number: saved.number, kind: saved.kind }, cors);
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: e.message }, cors);
    console.error('lettering-order: request failed:', (e as Error).name);
    return reply(500, { error: 'Something went wrong' }, cors);
  }
}
