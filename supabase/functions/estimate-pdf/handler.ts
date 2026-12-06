/* ============================================================
   estimate-pdf/handler.ts — request handling for the `estimate-pdf` Edge Function

   WHY THIS EXISTS: "Add to Trello" must attach a PDF that looks like the user's Save as PDF. The browser sends a cleaned
   copy of the printed estimate page (view + html); this function checks it, makes the PDF with Cloudflare Browser Run
   and returns it as base64. The existing `trello` function then creates the card and attaches the PDF.

   WHAT IT NEVER DOES: deploy, run a script, fetch an address the caller chose, accept a title / user id / Cloudflare option
   from the caller, merge stored data into the html, relay Cloudflare's reply body, or log the html, a name, an email, a
   phone, a user id, a token, an account id or a URL.

   ORDER (exact; nothing later runs when an earlier step refuses):
     1 method and origin   2 identity (Supabase Auth, anon key rejected)   3 Pro check (fails closed)
     4 body as BYTES with a running cap, UTF-8 (fatal), no NUL, JSON, exact keys {view, html}
     5 sanitize + structure check (REFUSE, NEVER REPAIR)   6 leak check (summary / itemized)
     7 limits (insert-first)   8 render (Cloudflare Browser Run)   9 verify the PDF   10 update the log row, prune, reply

   LIMITS: per user 3 per rolling 60 s and 10 per 24 h; global budget 80 % of Cloudflare's free 600,000 browser ms a day.
   The log table (estimate_pdf_renders) holds only: when, which account, which view, how long, the outcome. Never any content.

   SECRETS: CF_ACCOUNT_ID and CF_API_TOKEN (Edge Function secrets). Supabase's own URL / anon key / service role key come from
   the runtime, as in `trello`.

   No imports on purpose: a cold start only has to load this file, and the file runs unchanged under Node for the tests
   (fetch, env and the clock are injected).

   Rules that tests prove one at a time (tools/verify/estimate_pdf_mutation.mjs) end with a trailing `// R:<name>` comment.
   ============================================================ */

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  CF_ACCOUNT_ID: string;
  CF_API_TOKEN: string;
}

export interface Deps {
  env: Env;
  fetch: typeof fetch;
  allowedOrigins?: string[];
  // injected so the tests can run on a fake clock; the defaults are the real ones
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/* ---------- every number in one place ---------- */

export const ALLOWED_ORIGINS = ['https://chemcalc.co', 'https://testing.chemcalc.co'];
export const MAX_BODY_BYTES = 2500000;          // the whole request, read as bytes (the envelope is part of it)
export const MAX_HTML_CHARS = 2500000;
export const MAX_DATA_URI_CHARS = 400000;       // one data: image, whole URI
export const MAX_DEPTH = 64;                    // deepest element nesting (corpus maximum x 4, floor 64: see SNAPSHOT_CONTRACT.md)
export const MAX_ELEMENTS = 20000;              // element count (corpus maximum x 4, floor 20,000: see SNAPSHOT_CONTRACT.md)
export const MAX_PDF_BYTES = 1200000;           // trello's attach limit is 1,500,000 bytes / 2,100,000 body characters
export const MAX_PDF_PAGES = 20;
export const LIMIT_PER_MINUTE = 3;
export const LIMIT_MINUTE_MS = 60000;
export const LIMIT_PER_DAY = 10;
export const DAY_MS = 86400000;
export const USER_ROWS_READ = 100;
export const GLOBAL_BUDGET_MS = 480000;         // 80 % of Cloudflare's free 600,000 browser ms per UTC day
export const GLOBAL_ROWS_CAP = 1001;
export const UNKNOWN_RENDER_MS = 3000;          // a row without ms, and every fresh 'started' row, counts this much
export const STARTED_FRESH_MS = 150000;
export const RETENTION_DAYS = 90;
export const CF_CALL_TIMEOUT_MS = 35000;
export const CF_DEADLINE_MS = 100000;
export const CF_MIN_REMAINING_MS = 15000;
export const CF_MAX_RETRIES = 3;
export const CF_RETRY_DEFAULT_S = 10;
export const CF_RETRY_MAX_S = 12;
export const CF_NAV_TIMEOUT_MS = 30000;
export const CF_REJECT_RESOURCE_TYPES = ['script', 'xhr', 'fetch', 'websocket', 'eventsource', 'media', 'texttrack', 'ping', 'prefetch'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEWS = ['summary', 'itemized', 'internal'];

/* ---------- error codes (one table; the second item is the plain-text message) ---------- */

const ERRORS = {
  unauthorized:         [401, 'Please sign in again to make the PDF.'],
  pro_required:         [403, 'The PDF for Trello needs a Pro plan.'],
  pro_check_failed:     [403, 'We could not check your plan. Please try again.'],
  method:               [405, 'Method not allowed.'],
  bad_request:          [400, 'Invalid request.'],
  unsafe_html:          [400, 'The estimate page contains something that cannot be printed safely.'],
  external_resource:    [400, 'The estimate page points to something outside itself. Logos and images must be embedded in the page.'],
  unsupported_image:    [400, 'An image in the estimate page is not a supported type or is too large.'],
  too_large:            [413, 'That request is too large.'],
  leak_check:           [422, 'The estimate page contains internal figures that must not be in this view.'],
  view_mismatch:        [422, 'The estimate page does not match the requested view.'],
  non_print_content:    [422, 'The estimate page contains content that is not meant to print.'],
  limit:                [429, 'Too many PDFs just now. Wait a minute and try again.'],
  limit_day:            [429, 'You have reached the limit of 10 PDFs for Trello today.'],
  config:               [500, 'PDF making is not available right now.'],
  render_failed:        [502, 'Could not make the PDF. Please try again.'],
  busy:                 [503, 'PDF making is busy. Please try again in a minute.'],
  busy_today:           [503, 'PDF making is busy for today. Try again tomorrow, or create the card without the PDF.'],
  db_unavailable:       [503, 'Could not reach your account data. Please try again.'],
  auth_unavailable:     [503, 'Could not verify your sign-in. Please try again.'],
} as const;
type ErrCode = keyof typeof ERRORS;

export class HttpError extends Error {
  status: number;
  code: string;
  reason: string;
  constructor(code: ErrCode, message?: string, reason = '') {
    super(message ?? ERRORS[code][1]);
    this.status = ERRORS[code][0];
    this.code = code;
    this.reason = reason;
  }
}
const fail = (code: ErrCode, reason = '', message?: string): never => { throw new HttpError(code, message, reason); };

/* ---------- small helpers ---------- */

function corsHeaders(req: Request, allowed: string[]): Record<string, string> {
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '7200',
  };
  if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function reply(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// Everything that is logged goes through here: any secret value is replaced, and the line is cut short.
function scrub(text: unknown, secrets: string[] = []): string {
  let s = String(text ?? '');
  for (const secret of secrets) if (secret) s = s.split(secret).join('[redacted]');   // R:log_scrub
  return s.replace(/([?&](?:key|token)=)[^&\s)"']+/gi, '$1[redacted]').slice(0, 300);
}

/* ---------- Supabase (identity, the profiles row, the render log) ---------- */

function bearerOf(key: string): Record<string, string> {
  return key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

function rest(d: Deps, path: string, init: RequestInit = {}): Promise<Response> {
  return d.fetch(`${d.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...bearerOf(d.env.SUPABASE_SERVICE_ROLE_KEY), 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(8000),
  });
}

async function verifiedUserId(req: Request, d: Deps): Promise<string> {
  const m = /^Bearer\s+([A-Za-z0-9._~+\/-]+=*)$/.exec(req.headers.get('Authorization') ?? '');
  if (!m) throw new HttpError('unauthorized');   // R:bearer_format
  let res: Response;
  try {
    res = await d.fetch(`${d.env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: d.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${m[1]}` },
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    console.error('estimate-pdf: auth lookup failed:', (e as Error).name);
    throw new HttpError('auth_unavailable');
  }
  // The anon key (and any token without a user in it) is rejected here: Auth answers 4xx instead of a user.
  if (!res.ok) throw new HttpError('unauthorized');   // R:identity_not_ok
  const user = await res.json().catch(() => null) as { id?: unknown; is_anonymous?: unknown } | null;
  if (!user || typeof user.id !== 'string' || !UUID_RE.test(user.id) || user.is_anonymous === true) throw new HttpError('unauthorized');   // R:identity_user_shape
  return user.id.toLowerCase();
}

// The server-side plan check. Pro = tier 'pro' or an active subscription. Fails closed: a lookup error, a missing profile row
// or an unexpected answer is a denial, never a pass.
async function requirePro(d: Deps, uid: string): Promise<void> {
  let res: Response;
  try {
    res = await rest(d, `profiles?id=eq.${uid}&select=tier,subscription_status`);
  } catch (e) {
    console.error('estimate-pdf: plan lookup failed:', (e as Error).name);
    throw new HttpError('pro_check_failed');
  }
  if (!res.ok) throw new HttpError('pro_check_failed');   // R:pro_lookup_status
  const rows = await res.json().catch(() => null) as Array<{ tier?: unknown; subscription_status?: unknown }> | null;
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || typeof rows[0] !== 'object') throw new HttpError('pro_check_failed');   // R:pro_rows_shape
  if (rows[0].tier === 'pro' || rows[0].subscription_status === 'active') return;
  throw new HttpError('pro_required');   // R:pro_not_pro
}

/* ---------- step 4: the body, as bytes, with a running cap ---------- */

async function readBodyBytes(req: Request): Promise<Uint8Array> {
  const declared = req.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) throw new HttpError('too_large');   // R:cl_cap
  if (!req.body) throw new HttpError('bad_request');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BODY_BYTES) { await reader.cancel().catch(() => {}); throw new HttpError('too_large'); }   // R:body_cap
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/* ---------- step 4 (after the byte cap): UTF-8 (fatal), no NUL, JSON, exactly {view, html} ---------- */

export function parseEnvelope(bytes: Uint8Array): { view: string; html: string } {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new HttpError('bad_request', undefined, 'utf8'); }   // R:utf8_fatal
  if (text.indexOf('\u0000') !== -1) throw new HttpError('bad_request', undefined, 'nul');   // R:nul_text
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new HttpError('bad_request', undefined, 'json'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError('bad_request', undefined, 'envelope');   // R:json_object
  const b = parsed as Record<string, unknown>;
  const keys = Object.keys(b).sort();
  if (keys.length !== 2 || keys[0] !== 'html' || keys[1] !== 'view') throw new HttpError('bad_request', undefined, 'keys');   // R:exact_keys
  if (typeof b.view !== 'string' || !VIEWS.includes(b.view)) throw new HttpError('bad_request', undefined, 'view');   // R:view_enum
  if (typeof b.html !== 'string') throw new HttpError('bad_request', undefined, 'html_type');   // R:html_type
  if (b.html.trim() === '') throw new HttpError('bad_request', undefined, 'html_empty');   // R:html_empty
  if (b.html.length > MAX_HTML_CHARS) throw new HttpError('too_large', undefined, 'html_chars');   // R:html_cap
  if (b.html.indexOf('\u0000') !== -1) throw new HttpError('bad_request', undefined, 'nul_html');   // R:nul_html
  return { view: b.view, html: b.html };
}

/* ============================================================
   step 5: the sanitizer. ONE hand-written linear tokenizer. Every rule REFUSES; nothing is ever rewritten, so there is no
   parser difference to exploit. Only well-formed, serialized-from-a-DOM pages pass.
   ============================================================ */

export const TAGS = new Set([
  'html', 'head', 'meta', 'title', 'style', 'body', 'div', 'span', 'p', 'label', 'strong', 'b', 'em', 'i', 'u', 'small', 'sub', 'sup',
  'br', 'hr', 'a', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col', 'caption',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'header', 'footer', 'main', 'aside', 'img', 'input', 'select', 'option', 'textarea',
  'svg', 'g', 'path', 'line', 'circle', 'rect', 'polyline', 'polygon', 'symbol', 'use',
]);
export const VOID = new Set(['br', 'hr', 'img', 'input', 'col', 'meta', 'wbr']);
export const SVG_TAGS = new Set(['svg', 'g', 'path', 'line', 'circle', 'rect', 'polyline', 'polygon', 'symbol', 'use']);
export const TEXT_ONLY = new Set(['textarea', 'title', 'option']);   // their text may not contain a raw "<": no element or comment inside
const SVG_ATTRS = ['viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'transform'];
export const GLOBAL_ATTRS = new Set(['class', 'id', 'style', 'lang', 'dir', 'role', 'title', 'aria-hidden', 'aria-label', 'hidden']);
const TAG_ATTRS: Record<string, Set<string>> = {
  meta: new Set(['charset']),
  a: new Set(['href']),
  img: new Set(['src', 'alt', 'width', 'height']),
  input: new Set(['type', 'value', 'placeholder', 'checked', 'disabled', 'readonly', 'size']),
  td: new Set(['colspan', 'rowspan', 'scope']),
  th: new Set(['colspan', 'rowspan', 'scope']),
  col: new Set(['span']),
  colgroup: new Set(['span']),
  textarea: new Set(['rows', 'cols', 'placeholder', 'readonly', 'disabled']),
  option: new Set(['value', 'selected']),
  svg: new Set([...SVG_ATTRS, 'xmlns']),
  g: new Set(SVG_ATTRS),
  path: new Set(SVG_ATTRS),
  line: new Set(SVG_ATTRS),
  circle: new Set(SVG_ATTRS),
  rect: new Set(SVG_ATTRS),
  polyline: new Set(SVG_ATTRS),
  polygon: new Set(SVG_ATTRS),
  symbol: new Set(SVG_ATTRS),
  use: new Set([...SVG_ATTRS, 'href']),
};
export const INPUT_TYPES = new Set(['text', 'number', 'date', 'email', 'tel', 'checkbox']);
export const BANNED_ATTRS = new Set(['srcset', 'srcdoc', 'ping', 'poster', 'background', 'action', 'formaction', 'xlink:href']);
export const AT_RULES = new Set(['media', 'page', 'keyframes', 'supports']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const CSS_BAD_FUNCTION_RE = /(?<![A-Za-z0-9_])(?:-(?:webkit|moz|o|ms)-)?(?:image-set|src|cross-fade|element|paint|image|expression)\s*\(/i;
const BASE64_CHAR_RE = /[A-Za-z0-9+/]/;
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export interface Analysis {
  elements: Array<{ tag: string; attrs: Map<string, string>; depth: number }>;
  texts: string[];            // decoded text nodes outside <style>, in order
  internalCopyText: boolean;  // the text "INTERNAL COPY" sits inside an element with the class token print-internal-label
  maxDepth: number;
  elementCount: number;
  body: Map<string, string> | null;
}

const isWs = (c: number) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
const isAlpha = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isDigit = (c: number) => c >= 48 && c <= 57;
const isHex = (c: number) => isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);

// d. entities: only &amp; &lt; &gt; &quot; &apos; &nbsp; and numeric references; everything else is refused.
function decodeEntities(s: string): string {
  if (s.indexOf('&') === -1) return s;
  let out = '';
  let i = 0;
  for (;;) {
    const j = s.indexOf('&', i);
    if (j === -1) { out += s.slice(i); return out; }
    out += s.slice(i, j);
    if (s.charCodeAt(j + 1) === 35) {                                   // &#
      let k = j + 2;
      const hex = (s.charCodeAt(k) | 32) === 120;                       // x or X
      if (hex) k++;
      const start = k;
      while (k < s.length && k - start < 8 && (hex ? isHex(s.charCodeAt(k)) : isDigit(s.charCodeAt(k)))) k++;
      if (k === start || s.charCodeAt(k) !== 59) fail('unsafe_html', 'entity');   // R:entity_numeric_shape
      const cp = parseInt(s.slice(start, k), hex ? 16 : 10);
      const bad = cp === 0 || (cp < 32 && cp !== 9 && cp !== 10 && cp !== 13) || (cp >= 127 && cp <= 159) || (cp >= 0xD800 && cp <= 0xDFFF) || cp > 0x10FFFF;
      if (bad) fail('unsafe_html', 'entity_value');   // R:entity_numeric_value
      out += String.fromCodePoint(cp);
      i = k + 1;
    } else {
      let k = j + 1;
      while (k < s.length && k - j <= 8 && isAlpha(s.charCodeAt(k))) k++;
      const name = s.slice(j + 1, k);
      if (s.charCodeAt(k) !== 59 || !Object.prototype.hasOwnProperty.call(ENTITIES, name)) fail('unsafe_html', 'entity_name');   // R:entity_unknown
      out += ENTITIES[name];
      i = k + 1;
    }
  }
}

// Comments are removed the way a browser reads CSS: a "/*" inside a quoted string, or inside an unquoted url( ... ), is NOT a comment.
// (Sentinel review of c4c1a8e, finding 1: a string such as content:"/*" used to hide a live url() from every check below.)
function stripCssComments(raw: string): string {
  const n = raw.length;
  let out = '';
  let run = 0;
  let i = 0;
  let urlCleanEnd = -1;   // raw up to this index was already searched for "/*" by an earlier url( check, so a later url( inside it need not search again (keeps the scan linear)
  while (i < n) {
    const c = raw.charCodeAt(i);
    if (c === 34 || c === 39) {                                        // " or ': a string runs to its closing quote on the same line
      let j = i + 1;
      while (j < n && raw.charCodeAt(j) !== c && raw.charCodeAt(j) !== 10 && raw.charCodeAt(j) !== 13 && raw.charCodeAt(j) !== 12) j++;
      if (j >= n || raw.charCodeAt(j) !== c) fail('unsafe_html', 'css_string');   // R:css_string_unterminated
      i = j + 1;
      continue;
    }
    if (c === 47 && raw.charCodeAt(i + 1) === 42) {                    // /*
      const b = raw.indexOf('*/', i + 2);
      if (b === -1) fail('unsafe_html', 'css_comment');   // R:css_comment_unterminated
      out += raw.slice(run, i) + ' ';
      i = b + 2;
      run = i;
      continue;
    }
    if ((c === 117 || c === 85) && raw.slice(i, i + 4).toLowerCase() === 'url(') {   // u or U: an unquoted url token holds no comments
      if (i + 4 > urlCleanEnd) {
        const close = raw.indexOf(')', i + 4);
        const stop = close === -1 ? n : close;
        if (raw.slice(i + 4, stop).indexOf('/*') !== -1) fail('unsafe_html', 'css_url_comment');   // R:css_url_comment
        urlCleanEnd = stop;
      }
      i += 4;
      continue;
    }
    i++;
  }
  return out + raw.slice(run);
}

// g. CSS (a <style> element's raw text or a decoded style attribute): after removing comments
function checkCss(raw: string): void {
  const css = stripCssComments(raw);
  if (css.indexOf('\\') !== -1) fail('unsafe_html', 'css_backslash');   // R:css_backslash
  for (let at = css.indexOf('@'); at !== -1; at = css.indexOf('@', at + 1)) {
    let k = at + 1;
    while (k < css.length && /[A-Za-z0-9_-]/.test(css[k])) k++;
    if (!AT_RULES.has(css.slice(at + 1, k).toLowerCase())) fail('unsafe_html', 'css_at_rule');   // R:css_at_rule
  }
  if (CSS_BAD_FUNCTION_RE.test(css)) fail('unsafe_html', 'css_function');   // R:css_function
  const low = css.toLowerCase();
  if (low.indexOf('javascript:') !== -1 || low.indexOf('vbscript:') !== -1) fail('unsafe_html', 'css_script_url');   // R:css_script_url
  let urls = 0;
  let good = 0;
  for (let at = low.indexOf('url('); at !== -1; at = low.indexOf('url(', at + 1)) {
    urls++;
    let k = at + 4;
    while (k < css.length && isWs(css.charCodeAt(k))) k++;
    let quote = '';
    if (css[k] === '"' || css[k] === "'") { quote = css[k]; k++; }
    if (css[k] === '#') {
      k++;
      const s = k;
      while (k < css.length && /[A-Za-z0-9_-]/.test(css[k])) k++;
      if (k === s) continue;
    } else if (low.startsWith('data:image/', k)) {
      const m = /^data:image\/(png|jpeg|gif|webp);base64,/.exec(low.slice(k, k + 40));
      if (!m) continue;
      const dataStart = k;
      k += m[0].length;
      const s = k;
      while (k < css.length && BASE64_CHAR_RE.test(css[k])) k++;
      while (k < css.length && css[k] === '=' && k - s < 400000) k++;
      if (k === s || k - dataStart > MAX_DATA_URI_CHARS) continue;
    } else continue;
    if (quote) { if (css[k] !== quote) continue; k++; }
    while (k < css.length && isWs(css.charCodeAt(k))) k++;
    if (css[k] !== ')') continue;
    good++;
  }
  if (urls !== good) fail('unsafe_html', 'css_url');   // R:css_url_pattern
}

function checkImageSrc(v: string): void {
  const t = v.trim();
  if (/^(https?:)?\/\//i.test(t)) fail('external_resource', 'img_external');   // R:img_external
  const m = /^data:image\/(png|jpeg|gif|webp);base64,/i.exec(t.slice(0, 40));
  if (!m) fail('unsupported_image', 'img_type');   // R:img_type
  if (t.length > MAX_DATA_URI_CHARS) fail('unsupported_image', 'img_size');   // R:img_size
  if (!BASE64_BODY_RE.test(t.slice(m![0].length))) fail('unsupported_image', 'img_base64');   // R:img_base64
}

function checkAnchorHref(v: string): void {
  const t = v.trim();
  if (!/^(https?:\/\/|mailto:|tel:|#)/i.test(t)) fail('unsafe_html', 'href_scheme');   // R:href_scheme
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (c <= 32 || (c >= 127 && c <= 159)) fail('unsafe_html', 'href_whitespace'); }   // R:href_whitespace
}

function checkAttribute(tag: string, name: string, value: string): void {
  if (name.startsWith('on')) fail('unsafe_html', 'event_attr');   // R:attr_on
  if (name.startsWith('data-')) fail('unsafe_html', 'data_attr');   // R:attr_data
  if (BANNED_ATTRS.has(name)) fail('unsafe_html', 'banned_attr');   // R:attr_banned
  if (!GLOBAL_ATTRS.has(name) && !(TAG_ATTRS[tag]?.has(name))) fail('unsafe_html', 'attr_not_allowed');   // R:attr_default_deny
  if (name === 'style') checkCss(value);
  else if (tag === 'a' && name === 'href') checkAnchorHref(value);
  else if (tag === 'img' && name === 'src') checkImageSrc(value);
  else if (tag === 'use' && name === 'href') { if (!/^#[A-Za-z0-9_.:-]*$/.test(value.trim())) fail('unsafe_html', 'use_href'); }   // R:use_href
  else if (tag === 'svg' && name === 'xmlns') { if (value !== 'http://www.w3.org/2000/svg') fail('unsafe_html', 'xmlns'); }   // R:svg_xmlns
  else if (tag === 'input' && name === 'type') { if (!INPUT_TYPES.has(value.trim().toLowerCase())) fail('unsafe_html', 'input_type'); }   // R:input_type
  else if (tag === 'meta' && name === 'charset') { if (!/^[A-Za-z0-9_-]{1,40}$/.test(value)) fail('unsafe_html', 'meta_charset'); }   // R:meta_charset
}

// a. structure. Returns what the leak check needs; throws HttpError for every refusal.
export function analyzeHtml(html: string): Analysis {
  const n = html.length;
  const out: Analysis = { elements: [], texts: [], internalCopyText: false, maxDepth: 0, elementCount: 0, body: null };
  const stack: string[] = [];
  const labelStack: boolean[] = [];
  let labelOpen = 0;
  let svgDepth = 0;
  let i = 0;
  let sawDoctype = false;
  let sawRoot = false;
  while (i < n && isWs(html.charCodeAt(i))) i++;
  while (i < n) {
    const lt = html.indexOf('<', i);
    const textEnd = lt === -1 ? n : lt;
    if (textEnd > i) {
      const text = html.slice(i, textEnd);
      if (stack.length === 0 && text.trim() !== '') fail('unsafe_html', 'text_at_root');   // R:text_at_root
      const decoded = decodeEntities(text);
      if (decoded.trim() !== '') out.texts.push(decoded);
      if (labelOpen > 0 && decoded.indexOf('INTERNAL COPY') !== -1) out.internalCopyText = true;
    }
    if (lt === -1) break;
    i = lt;
    const c1 = html.charCodeAt(i + 1);
    if (c1 === 33) {                                                        // <!
      if (html.startsWith('<!--', i)) {
        const end = html.indexOf('-->', i + 4);
        if (end === -1) fail('unsafe_html', 'comment_unterminated');   // R:comment_unterminated
        const body = html.slice(i + 4, end);
        if (body.charCodeAt(0) === 62 || body.startsWith('->') || html.startsWith('<!-->', i) || html.startsWith('<!--->', i)) fail('unsafe_html', 'comment_empty_form');   // R:comment_short_form
        if (body.indexOf('--!>') !== -1) fail('unsafe_html', 'comment_bang_end');   // R:comment_bang_end
        if (/^\s*\[\s*if\b/i.test(body) || body.indexOf('<![') !== -1) fail('unsafe_html', 'comment_conditional');   // R:comment_conditional
        if (stack.length > 0 && TEXT_ONLY.has(stack[stack.length - 1])) fail('unsafe_html', 'markup_in_text_element');   // R:text_only_children
        i = end + 3;
        continue;
      }
      const dt = /^<!doctype\s+html\s*>/i.exec(html.slice(i, i + 40));
      if (dt && !sawDoctype && stack.length === 0 && !sawRoot) { sawDoctype = true; i += dt[0].length; continue; }   // R:doctype_once
      fail('unsafe_html', 'bang');   // R:bang_other
    }
    if (c1 === 63) fail('unsafe_html', 'processing_instruction');   // R:pi
    if (c1 === 47) {                                                        // </name>
      let k = i + 2;
      const s = k;
      while (k < n && /[A-Za-z0-9-]/.test(html[k])) k++;
      const name = html.slice(s, k).toLowerCase();
      if (!isAlpha(html.charCodeAt(s))) fail('unsafe_html', 'close_name');   // R:tag_name
      while (k < n && isWs(html.charCodeAt(k))) k++;
      if (html[k] !== '>') fail('unsafe_html', 'close_shape');   // R:tag_unclosed
      if (VOID.has(name)) fail('unsafe_html', 'close_void');   // R:close_void
      if (stack.length === 0 || stack[stack.length - 1] !== name) fail('unsafe_html', 'close_mismatch');   // R:close_mismatch
      stack.pop();
      if (labelStack.pop()) labelOpen--;
      if (name === 'svg') svgDepth--;
      i = k + 1;
      continue;
    }
    if (!isAlpha(c1)) fail('unsafe_html', 'lt_in_text');   // R:tag_name_start
    // open tag
    let k = i + 1;
    while (k < n && /[A-Za-z0-9-]/.test(html[k])) k++;
    const tag = html.slice(i + 1, k).toLowerCase();
    if (tag === 'link') fail('external_resource', 'link_tag');   // R:link_tag
    if (!TAGS.has(tag)) fail('unsafe_html', 'tag_not_allowed');   // R:tag_default_deny
    if (stack.length > 0 && TEXT_ONLY.has(stack[stack.length - 1])) fail('unsafe_html', 'markup_in_text_element');   // R:text_only_children
    if (stack.length === 0 && (tag !== 'html' || sawRoot)) fail('unsafe_html', 'root_element');   // R:root_html
    if (tag === 'svg') svgDepth++;
    else if (SVG_TAGS.has(tag) && svgDepth === 0) fail('unsafe_html', 'svg_outside');   // R:svg_outside
    const attrs = new Map<string, string>();
    let selfClose = false;
    for (;;) {
      const afterName = k;
      while (k < n && isWs(html.charCodeAt(k))) k++;
      if (k >= n) fail('unsafe_html', 'tag_unclosed');   // R:tag_unclosed_open
      const ch = html[k];
      if (ch === '>') { k++; break; }
      if (ch === '/') {
        if (html[k + 1] !== '>') fail('unsafe_html', 'slash_in_tag');   // R:tag_slash
        selfClose = true; k += 2; break;
      }
      if (k === afterName) fail('unsafe_html', 'attr_separator');   // R:attr_separator
      const ns = k;
      if (!(isAlpha(html.charCodeAt(k)) || ch === '_' || ch === ':')) fail('unsafe_html', 'attr_name');   // R:attr_name
      k++;
      while (k < n && /[-A-Za-z0-9_:.]/.test(html[k])) k++;
      const name = html.slice(ns, k).toLowerCase();
      let value = '';
      let p = k;
      while (p < n && isWs(html.charCodeAt(p))) p++;
      if (html[p] === '=') {
        p++;
        while (p < n && isWs(html.charCodeAt(p))) p++;
        const q = html[p];
        if (q === '"' || q === "'") {
          const e = html.indexOf(q, p + 1);
          if (e === -1) fail('unsafe_html', 'attr_unclosed');   // R:attr_quote_unclosed
          value = html.slice(p + 1, e);
          k = e + 1;
        } else {
          const vs = p;
          while (p < n && !isWs(html.charCodeAt(p)) && !'"\'<>=`'.includes(html[p])) p++;
          if (p === vs) fail('unsafe_html', 'attr_value');   // R:attr_value
          value = html.slice(vs, p);
          k = p;
        }
      }
      if (attrs.has(name)) fail('unsafe_html', 'attr_duplicate');   // R:attr_duplicate
      const decoded = decodeEntities(value);
      checkAttribute(tag, name, decoded);
      attrs.set(name, decoded);
    }
    if (tag === 'meta' && attrs.size !== 1) fail('unsafe_html', 'meta_attrs');   // R:meta_only_charset
    if (selfClose && !VOID.has(tag) && !SVG_TAGS.has(tag)) fail('unsafe_html', 'selfclose_html');   // R:selfclose_html
    out.elementCount++;
    if (out.elementCount > MAX_ELEMENTS) fail('unsafe_html', 'too_many_elements');   // R:element_cap
    const depth = stack.length + 1;
    if (depth > out.maxDepth) out.maxDepth = depth;
    if (depth > MAX_DEPTH) fail('unsafe_html', 'too_deep');   // R:depth_cap
    out.elements.push({ tag, attrs, depth });
    if (tag === 'body') { if (out.body) fail('unsafe_html', 'two_bodies'); out.body = attrs; }   // R:one_body
    if (stack.length === 0) sawRoot = true;
    i = k;
    if (tag === 'style') {
      // raw text up to the closing tag; the text may not contain "<"
      const e = html.indexOf('<', i);
      if (e === -1 || !html.startsWith('</', e) || html.slice(e + 2, e + 7).toLowerCase() !== 'style') fail('unsafe_html', 'style_lt');   // R:style_lt
      let z = e + 7;
      while (z < n && isWs(html.charCodeAt(z))) z++;
      if (html[z] !== '>') fail('unsafe_html', 'style_close');   // R:style_close
      checkCss(html.slice(i, e));
      i = z + 1;
      if (selfClose) fail('unsafe_html', 'selfclose_html');
      continue;
    }
    if (selfClose || VOID.has(tag)) {
      if (tag === 'svg' && selfClose) svgDepth--;
      continue;
    }
    stack.push(tag);
    const isLabel = tokens(attrs.get('class')).includes('print-internal-label');
    labelStack.push(isLabel);
    if (isLabel) labelOpen++;
  }
  if (stack.length !== 0) fail('unsafe_html', 'unclosed_elements');   // R:unclosed_elements
  return out;
}

/* ============================================================
   step 6: the leak check (structural). Summary and Itemized must never carry cost, markup, profit, margin or wholesale
   figures. Whole class tokens and exact ids only: `internalSummaryFull` (the customer-visible totals block) and
   `print-internal-label` (the INTERNAL COPY line) are different names from the cost block's `internal-summary` / `internal-label`.
   ============================================================ */

export const LEAK_CLASSES = ['col-cost', 'col-markup', 'col-retail', 'markup-control', 'markup-input', 'cost-input', 'markup-row-input', 'internal-summary', 'internal-label'];
export const LEAK_IDS = ['internalsummary', 'sumcostmaterials', 'grossprofit', 'marginpct', 'materialsmarkup'];
export const LEAK_PHRASES = ['your cost (materials)', 'your cost ($)', 'markup %', 'gross profit', 'internal - not visible to customer'];
export const NON_PRINT_CLASSES = ['d-print-none', 'd-none', 'modal', 'modal-dialog', 'modal-backdrop', 'help-popover'];
const PRINT_BODY_CLASSES = ['print-summary', 'print-itemized', 'print-internal'];

const tokens = (v: string | undefined): string[] => (v ?? '').toLowerCase().split(/\s+/).filter(Boolean);

export function leakCheck(view: string, a: Analysis): void {
  if (!a.body) fail('view_mismatch', 'no_body');   // R:body_required
  const bodyTokens = tokens(a.body!.get('class'));
  const present = PRINT_BODY_CLASSES.filter((c) => bodyTokens.includes(c));
  if (present.length !== 1 || present[0] !== `print-${view}`) fail('view_mismatch', 'body_class');   // R:body_class
  const hasInternalLabel = a.elements.some((e) => tokens(e.attrs.get('class')).includes('print-internal-label'));
  if (view === 'internal') {
    if (!a.internalCopyText) fail('view_mismatch', 'internal_copy_missing');   // R:internal_copy_required
  } else if (hasInternalLabel) fail('view_mismatch', 'internal_label_in_customer_view');   // R:internal_label_customer
  for (const e of a.elements) {
    const cl = tokens(e.attrs.get('class'));
    if (cl.some((t) => NON_PRINT_CLASSES.includes(t))) fail('non_print_content', 'class');   // R:nonprint_class
    if (e.attrs.has('hidden')) fail('non_print_content', 'hidden');   // R:nonprint_hidden
  }
  if (view === 'internal') return;
  for (const e of a.elements) {
    const cl = tokens(e.attrs.get('class'));
    if (cl.some((t) => LEAK_CLASSES.includes(t))) fail('leak_check', 'class');   // R:leak_class
    const id = (e.attrs.get('id') ?? '').toLowerCase();
    if (id && LEAK_IDS.includes(id)) fail('leak_check', 'id');   // R:leak_id
  }
  const text = a.texts.join(' ').replace(/[\s ]+/g, ' ').toLowerCase();
  for (const p of LEAK_PHRASES) if (text.indexOf(p) !== -1) fail('leak_check', 'phrase');   // R:leak_phrase
}

/* ---------- the whole check that steps 5 and 6 make ---------- */

export function checkSnapshot(view: string, html: string): Analysis {
  const a = analyzeHtml(html);
  leakCheck(view, a);
  return a;
}

/* ============================================================
   step 7: limits (insert-first, so concurrent presses cannot all pass)
   ============================================================ */

interface Admission { rowId: string }

const counted = (status: unknown) => status === 'started' || status === 'ok' || status === 'failed';

async function insertRow(d: Deps, uid: string, view: string): Promise<string> {
  let res: Response;
  try {
    res = await rest(d, 'estimate_pdf_renders?select=id', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ user_id: uid, view, status: 'started' }) });
  } catch (e) {
    console.error('estimate-pdf: log insert failed:', (e as Error).name);
    throw new HttpError('db_unavailable');
  }
  if (!res.ok) throw new HttpError('db_unavailable', undefined, 'insert_status');
  const rows = await res.json().catch(() => null) as Array<{ id?: unknown }> | null;
  const id = Array.isArray(rows) && rows[0] ? rows[0].id : null;
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new HttpError('db_unavailable', undefined, 'insert_shape');
  return id;
}

async function readRows(d: Deps, query: string): Promise<Array<{ id?: string; status?: string; ms?: number | null; created_at?: string }>> {
  let res: Response;
  try {
    res = await rest(d, `estimate_pdf_renders?${query}`);
  } catch (e) {
    console.error('estimate-pdf: log read failed:', (e as Error).name);
    throw new HttpError('db_unavailable');
  }
  if (!res.ok) throw new HttpError('db_unavailable', undefined, 'read_status');
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows)) throw new HttpError('db_unavailable', undefined, 'read_shape');
  return rows;
}

// best effort: a failed update leaves the row as it was ('started'), which counts until its window passes (accepted)
async function updateRow(d: Deps, id: string, columns: Record<string, unknown>): Promise<void> {
  try { await rest(d, `estimate_pdf_renders?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(columns) }); } catch (e) { console.error('estimate-pdf: log update failed:', (e as Error).name); }
}

async function admit(d: Deps, uid: string, view: string, ctx: Ctx): Promise<Admission> {
  const now = (d.now ?? Date.now)();
  const rowId = await insertRow(d, uid, view);   // R:insert_first
  ctx.logged = true;   // a log row exists from here on, so handle() prunes the log whatever the outcome
  // 2. this user: more than 3 in the last 60 s, or more than 10 in 24 h (the new row is included)
  const mine = await readRows(d, `user_id=eq.${uid}&created_at=gte.${encodeURIComponent(new Date(now - DAY_MS).toISOString())}&status=in.(started,ok,failed)&select=id,status,created_at&order=created_at.desc&limit=${USER_ROWS_READ}`);
  const own = mine.filter((r) => counted(r.status));
  const lastMinute = own.filter((r) => Date.parse(String(r.created_at)) > now - LIMIT_MINUTE_MS).length;
  if (lastMinute > LIMIT_PER_MINUTE) { await updateRow(d, rowId, { status: 'limited' }); throw new HttpError('limit', undefined, 'per_minute'); }   // R:limit_minute
  if (own.length > LIMIT_PER_DAY) { await updateRow(d, rowId, { status: 'limited' }); throw new HttpError('limit_day', undefined, 'per_day'); }   // R:limit_day
  // 3. everybody: the rows of the current UTC day against Cloudflare's free browser-time allowance
  const t = new Date(now);
  const dayStart = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())).toISOString();
  const today = await readRows(d, `created_at=gte.${encodeURIComponent(dayStart)}&status=in.(started,ok,failed)&select=ms,status,created_at&limit=${GLOBAL_ROWS_CAP}`);
  let used = 0;
  for (const r of today) {
    if (r.status === 'started') { if (now - Date.parse(String(r.created_at)) < STARTED_FRESH_MS) used += UNKNOWN_RENDER_MS; }   // R:global_started_fresh
    else used += typeof r.ms === 'number' ? r.ms : UNKNOWN_RENDER_MS;   // R:global_null_ms
  }
  if (today.length >= GLOBAL_ROWS_CAP) { await updateRow(d, rowId, { status: 'busy' }); throw new HttpError('busy_today', undefined, 'rows_cap'); }   // R:global_rows_cap
  if (used >= GLOBAL_BUDGET_MS) { await updateRow(d, rowId, { status: 'busy' }); throw new HttpError('busy_today', undefined, 'budget'); }   // R:global_budget
  return { rowId };
}

/* ============================================================
   step 8 and 9: render with Cloudflare Browser Run, verify the PDF
   ============================================================ */

async function readCapped(res: Response, cap: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const latin1 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 8192)));
  return s;
};

// F8: the page count by TWO methods that must agree: the number of /Type /Page objects (not /Pages) and the /Count of the
// root /Pages object. A PDF whose page objects live inside compressed object streams has neither, and is refused.
export function countPdfPages(bytes: Uint8Array): number | null {
  const text = latin1(bytes);
  let objects = 0;
  const pageRe = /\/Type\s*\/Page(?![A-Za-z])/g;
  while (pageRe.exec(text)) objects++;
  let rootCount: number | null = null;
  let roots = 0;
  for (const chunk of text.split('endobj')) {
    if (!/\/Type\s*\/Pages(?![A-Za-z])/.test(chunk)) continue;
    if (/\/Parent\b/.test(chunk)) continue;
    const m = /\/Count\s+(\d+)/.exec(chunk);
    if (m) { roots++; rootCount = parseInt(m[1], 10); }
  }
  if (objects === 0 || rootCount === null || roots !== 1) return null;   // R:pages_found
  if (objects !== rootCount) return null;   // R:pages_methods_agree
  return objects;
}

function renderBody(html: string): string {
  // Named keys only. Nothing the caller sends can add, change or remove a key; no stored data is merged into the html.
  return JSON.stringify({
    html,
    pdfOptions: { format: 'letter', printBackground: false, preferCSSPageSize: true },
    gotoOptions: { timeout: CF_NAV_TIMEOUT_MS },
    setJavaScriptEnabled: false,
    rejectResourceTypes: CF_REJECT_RESOURCE_TYPES,
  });
}

interface Rendered { bytes: Uint8Array; pages: number; ms: number }

// What one request knows about itself, for the single log line and the log row. Never any content.
interface Ctx {
  view: string;
  inBytes: number;
  htmlChars: number;
  pdfBytes: number;
  ms: number | null;       // what Cloudflare reported (X-Browser-Ms-Used) or, failing that, the measured wall time
  msSource: string;        // 'header' | 'wall' | '-'
  cfStatus: number;
  reason: string;
  rowId: string;
  logged: boolean;         // true once the log row is inserted (admit sets it)
}

async function render(d: Deps, html: string, ctx: Ctx): Promise<Rendered> {
  const now = d.now ?? Date.now;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const setTimer = d.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = d.clearTimer ?? ((h: unknown) => clearTimeout(h as number));
  const secrets = [d.env.CF_API_TOKEN, d.env.CF_ACCOUNT_ID];
  const url = `https://api.cloudflare.com/client/v4/accounts/${d.env.CF_ACCOUNT_ID}/browser-run/pdf`;
  const body = renderBody(html);
  const start = now();
  for (let attempt = 0; ; attempt++) {
    if (CF_DEADLINE_MS - (now() - start) < CF_MIN_REMAINING_MS) throw new HttpError('busy', undefined, 'deadline');   // R:deadline
    const t0 = now();
    const ac = new AbortController();
    const timer = setTimer(() => ac.abort(), CF_CALL_TIMEOUT_MS);
    let status = 0;
    let msHeader: string | null = null;
    let retryAfter: string | null = null;
    let bytes: Uint8Array | null = null;
    let errText = '';
    try {
      const res = await d.fetch(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${d.env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
        body,
        signal: ac.signal,
      });
      status = res.status;
      msHeader = res.headers.get('X-Browser-Ms-Used');
      retryAfter = res.headers.get('Retry-After');
      if (status === 200) bytes = await readCapped(res, MAX_PDF_BYTES);
      else errText = new TextDecoder().decode((await readCapped(res, 4000)) ?? new Uint8Array(0));
    } catch (e) {
      // log only the error's name (a failed fetch's message can carry the request URL, which holds the account id)
      console.error('estimate-pdf: render call failed:', scrub((e as Error)?.name, secrets));
      ctx.ms = Math.min(Math.max(0, now() - t0), 600000);
      ctx.msSource = 'wall';
      throw new HttpError('render_failed', undefined, 'cf_network');
    } finally {
      clearTimer(timer);
    }
    ctx.cfStatus = status;
    const wall = Math.min(Math.max(0, now() - t0), 600000);
    const parsed = msHeader !== null && msHeader.trim() !== '' ? Number(msHeader) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0) { ctx.ms = Math.min(Math.round(parsed), 600000); ctx.msSource = 'header'; }
    else { ctx.ms = wall; ctx.msSource = 'wall'; }
    if (status === 429) {
      if (/browser time limit exceeded/i.test(errText)) throw new HttpError('busy_today', undefined, 'cf_daily_limit');   // R:daily_429_no_retry
      if (attempt >= CF_MAX_RETRIES) throw new HttpError('busy', undefined, 'cf_429');   // R:retry_cap
      const ra = retryAfter !== null && retryAfter.trim() !== '' ? Number(retryAfter) : NaN;
      const waitS = Number.isFinite(ra) ? Math.min(Math.max(ra, 1), CF_RETRY_MAX_S) : CF_RETRY_DEFAULT_S;   // R:retry_after_clamp
      await sleep(waitS * 1000);
      continue;
    }
    if (status === 401 || status === 403) throw new HttpError('render_failed', undefined, 'cf_auth');   // R:cf_auth
    if (status !== 200) throw new HttpError('render_failed', undefined, 'cf_status');
    // 9. verify the PDF
    if (!bytes) throw new HttpError('render_failed', undefined, 'pdf_too_large');   // R:pdf_size_cap
    if (bytes.length < 5 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) !== '%PDF-') throw new HttpError('render_failed', undefined, 'not_pdf');   // R:pdf_magic
    const pages = countPdfPages(bytes);
    if (pages === null) throw new HttpError('render_failed', undefined, 'page_count');
    if (pages > MAX_PDF_PAGES) throw new HttpError('render_failed', undefined, 'too_many_pages');   // R:pages_cap
    return { bytes, pages, ms: ctx.ms ?? wall };
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 24576) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 24576)));
  return btoa(s);
}

/* ---------- logging: one line per request, only these fields ---------- */

function logLine(d: Deps, outcome: string, code: string, ctx: Ctx): void {
  const line = `estimate-pdf: outcome=${outcome} view=${ctx.view || '-'} in_bytes=${ctx.inBytes} pdf_bytes=${ctx.pdfBytes} ms=${ctx.ms ?? '-'} ms_source=${ctx.msSource} cf_status=${ctx.cfStatus || '-'} code=${code}${ctx.reason ? ' reason=' + ctx.reason : ''}`;
  const safe = scrub(line, [d.env.CF_API_TOKEN, d.env.CF_ACCOUNT_ID, d.env.SUPABASE_SERVICE_ROLE_KEY, d.env.SUPABASE_ANON_KEY]);
  if (outcome === 'ok') console.log(safe); else console.error(safe);
}

/* ---------- entry ---------- */

// Deletes log rows older than RETENTION_DAYS. Best effort: a throw or a non-2xx answer is ignored and never changes the reply.
async function pruneLog(d: Deps): Promise<void> {
  try { await rest(d, `estimate_pdf_renders?created_at=lt.${encodeURIComponent(new Date((d.now ?? Date.now)() - RETENTION_DAYS * DAY_MS).toISOString())}`, { method: 'DELETE' }); } catch { /* ignored */ }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const cors = corsHeaders(req, d.allowedOrigins ?? ALLOWED_ORIGINS);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'method', message: ERRORS.method[1] }, cors);   // R:method_post_only

  const ctx: Ctx = { view: '', inBytes: 0, htmlChars: 0, pdfBytes: 0, ms: null, msSource: '-', cfStatus: 0, reason: '', rowId: '', logged: false };
  try {
    if (!d.env.SUPABASE_URL || !d.env.SUPABASE_ANON_KEY || !d.env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError('config', undefined, 'supabase_env');
    if (!d.env.CF_ACCOUNT_ID || !d.env.CF_API_TOKEN) throw new HttpError('config', undefined, 'cf_env');   // R:config_cf

    // 2. identity first: nothing below runs for a caller Supabase Auth does not vouch for
    const uid = await verifiedUserId(req, d);
    // 3. Pro
    await requirePro(d, uid);

    // 4. body: bytes with a running cap, UTF-8 (fatal), no NUL, JSON, exactly {view, html}
    const bytes = await readBodyBytes(req);
    ctx.inBytes = bytes.length;
    const { view, html } = parseEnvelope(bytes);
    ctx.view = view;
    ctx.htmlChars = html.length;

    // 5 and 6. sanitize + structure, then the leak check
    checkSnapshot(view, html);

    // 7. limits (insert-first)
    const adm = await admit(d, uid, view, ctx);
    ctx.rowId = adm.rowId;

    // 8 and 9. render and verify. From here on the row is updated whatever happens.
    let rendered: Rendered;
    try {
      rendered = await render(d, html, ctx);
    } catch (e) {
      const code = e instanceof HttpError ? e.code : 'internal';
      await updateRow(d, adm.rowId, code === 'busy' || code === 'busy_today' ? { status: 'busy' } : { status: 'failed', ms: ctx.ms ?? 0 });
      throw e;
    }
    ctx.pdfBytes = rendered.bytes.length;
    await updateRow(d, adm.rowId, { status: 'ok', ms: rendered.ms });
    logLine(d, 'ok', 'ok', ctx);
    return reply(200, { pdfBase64: toBase64(rendered.bytes), pages: rendered.pages, bytes: rendered.bytes.length }, cors);
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.reason && !ctx.reason) ctx.reason = e.reason;
      logLine(d, 'refused', e.code, ctx);
      return reply(e.status, { error: e.code, message: e.message }, cors);
    }
    console.error('estimate-pdf: unexpected error:', scrub((e as Error)?.name, [d.env.CF_API_TOKEN, d.env.CF_ACCOUNT_ID]));
    return reply(500, { error: 'internal', message: 'Something went wrong. Please try again.' }, cors);
  } finally {
    // 10. retention: once for every request that wrote a log row, whatever its outcome, before the reply goes out (best effort)
    if (ctx.logged) await pruneLog(d);   // R:prune_call
  }
}
