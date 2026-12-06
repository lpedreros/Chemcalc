/* ============================================================
   logo-import/handler.ts — request handling for the `logo-import` Edge Function

   WHY THIS EXISTS: a server-made PDF cannot include a logo that lives on another website (a browser may SHOW such an image but may
   not READ its bytes). So when a Pro user saves a Logo URL, the browser calls this function with an EMPTY body. It reads the caller's
   own profiles row, downloads the image at biz_logo_url ONCE, keeps a copy in the public bucket `business-logos`, and records the
   copy's public address, the address it was made from and the time on the profile. Pages then draw the copy.

   WHAT IT NEVER DOES: take an address, a user id or a file name from the request (the body is not even read); fetch anything but https
   on port 443 from a public website name; trust the other server's Content-Type; turn certificate checking off; log an address, a
   query string, a host, an object path, a user id or a token (Drive and Dropbox share links carry secret tokens).

   ORDER (exact; nothing later runs when an earlier step refuses):
     1 method and origin   2 identity (Supabase Auth, anon key rejected), then ONE read of the caller's profiles row, Pro check (fails closed)
     3 empty address: delete the copy (all objects, then the three columns)   or   the same source within 30 days: 'unchanged'
     4 limits, insert-first, BEFORE any outbound request   5 make the address ready (Drive / Dropbox share links), check it, download it
     6 check the bytes (type from the first bytes, pixel size from the header)   7 store   8 record (conditional write), prune   9 reply

   LIMITS: per user 3 per rolling 60 s and 20 per 24 h; 1,000,000 bytes; one 10 s deadline for DNS, connect, headers, every redirect and the body.
   The log table (logo_import_log) holds only: when, which account, the outcome and a fixed reason code. Never an address, host, file or image.

   No imports on purpose: the file runs unchanged under Node for the tests and under Deno in Supabase (fetch, DNS, env and the clock are injected).
   Rules that tests prove one at a time (tools/verify/logo_import_mutation.mjs) end with a trailing `// R:<name>` comment.
   ============================================================ */

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

export interface Deps {
  env: Env;
  fetch: typeof fetch;
  // every IPv4 and IPv6 address the name resolves to; [] when nothing resolves; a thrown error means the lookup failed
  resolveHost: (host: string) => Promise<string[]>;
  allowedOrigins?: string[];
  // injected so the tests can run on a fake clock; the defaults are the real ones
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/* ---------- every number in one place ---------- */

export const ALLOWED_ORIGINS = ['https://chemcalc.co', 'https://testing.chemcalc.co'];
export const MAX_COPY_BYTES = 1000000;
export const FETCH_TIMEOUT_MS = 10000;          // one deadline: DNS, connect, headers, every redirect hop and the body
export const MAX_REDIRECTS = 3;
export const MAX_ADDRESS_CHARS = 2000;
export const LIMIT_PER_MINUTE = 3;
export const LIMIT_MINUTE_MS = 60000;
export const LIMIT_PER_DAY = 20;
export const DAY_MS = 86400000;
export const REFRESH_DAYS = 30;
export const MAX_SIDE_PX = 4096;
export const MAX_PIXELS = 16000000;
export const RETENTION_DAYS = 90;
export const PRUNE_SKIP_MS = 120000;            // objects younger than this are never pruned (a parallel import may own them)
export const USER_ROWS_READ = 100;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = 'business-logos';

/* ---------- error codes (one table; the second item is the plain-text message) ---------- */

const ERRORS = {
  unauthorized:     [401, 'Please sign in again.'],
  pro_required:     [403, 'Copying a logo needs a Pro plan.'],
  pro_check_failed: [403, 'We could not check your plan. Please try again.'],
  method:           [405, 'Method not allowed.'],
  bad_address:      [400, 'That logo address is not a web address we can use. It must start with https://.'],
  blocked:          [400, 'ChemCalc cannot download from that address.'],
  folder_link:      [400, 'That is a folder link. Paste the link to the logo file itself.'],
  fetch_failed:     [502, 'ChemCalc could not download that address. Check the link and try again.'],
  site_refused:     [502, 'That website would not let ChemCalc download the image. If it is in Google Drive or Dropbox, set sharing to "Anyone with the link" and paste that link.'],
  not_image:        [422, 'That link does not open a PNG, JPEG, GIF or WebP picture. If it is in Google Drive or Dropbox, set sharing to "Anyone with the link" and paste that link.'],
  too_large:        [413, 'That image is bigger than 1 MB.'],
  too_many_pixels:  [422, 'That image has too many pixels. Use one that is 4096 pixels or less on each side and no more than 16 million pixels in total.'],
  limit:            [429, 'Too many logo copies just now. Wait a minute and try again.'],
  limit_day:        [429, 'You have reached the daily limit for copying logos. Your logo still prints.'],
  changed:          [409, 'Your logo address changed while it was being copied. Save again to copy the new one.'],
  storage_failed:   [502, 'ChemCalc could not save the copy. Please try again.'],
  db_unavailable:   [503, 'Could not reach your account data. Please try again.'],
  auth_unavailable: [503, 'Could not verify your sign-in. Please try again.'],
  config:           [500, 'Logo copying is not available right now.'],
} as const;
type ErrCode = keyof typeof ERRORS;

// The ONLY words that ever reach the log row or the log line besides the outcome (no address, host, path, id or token among them).
export const REASONS = [
  'bad_address', 'folder_link', 'blocked', 'dns_unavailable', 'fetch_refused', 'site_status', 'redirect_limit', 'timeout',
  'not_image', 'too_large', 'too_many_pixels', 'storage_failed', 'db_failed', 'changed', 'limited_minute', 'limited_day',
] as const;
type Reason = typeof REASONS[number];

export class HttpError extends Error {
  status: number;
  code: string;
  reason: string;
  constructor(code: ErrCode, reason: Reason | '' = '') {
    super(ERRORS[code][1]);   // the message is always the fixed sentence: never an address, host or server text
    this.status = ERRORS[code][0];
    this.code = code;
    this.reason = reason;
  }
}

/* ---------- small helpers ---------- */

function corsHeaders(req: Request, allowed: string[]): Record<string, string> {
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '7200',
  };
  if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;   // R:cors_origin
  return h;
}

function reply(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },   // R:no_store
  });
}

// Everything that is logged goes through here: any secret value is replaced, and the line is cut short.
function scrub(text: unknown, secrets: string[] = []): string {
  let s = String(text ?? '');
  for (const secret of secrets) if (secret) s = s.split(secret).join('[redacted]');
  return s.replace(/([?&](?:key|token)=)[^&\s)"']+/gi, '$1[redacted]').slice(0, 300);
}

/* ---------- Supabase (identity, the profiles row, the limit log, storage) ---------- */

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

function storage(d: Deps, path: string, init: RequestInit = {}): Promise<Response> {
  return d.fetch(`${d.env.SUPABASE_URL}/storage/v1/${path}`, {
    ...init,
    headers: { ...bearerOf(d.env.SUPABASE_SERVICE_ROLE_KEY), ...(init.headers as Record<string, string> | undefined) },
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
    console.error('logo-import: auth lookup failed:', (e as Error).name);
    throw new HttpError('auth_unavailable');
  }
  // The anon key (and any token without a user in it) is rejected here: Auth answers 4xx instead of a user.
  if (!res.ok) throw new HttpError('unauthorized');   // R:identity_not_ok
  const user = await res.json().catch(() => null) as { id?: unknown; is_anonymous?: unknown } | null;
  if (!user || typeof user.id !== 'string' || !UUID_RE.test(user.id) || user.is_anonymous === true) throw new HttpError('unauthorized');   // R:identity_user_shape
  return user.id.toLowerCase();
}

interface Profile {
  tier?: unknown;
  subscription_status?: unknown;
  biz_logo_url?: unknown;
  biz_logo_copy_url?: unknown;
  biz_logo_copy_source?: unknown;
  biz_logo_copied_at?: unknown;
}

// ONE service-role read of the caller's own row. Pro = tier 'pro' or an active subscription. Fails closed: a lookup error, a missing
// row or an unexpected answer is a denial, never a pass.
async function readProfile(d: Deps, uid: string): Promise<Profile> {
  let res: Response;
  try {
    res = await rest(d, `profiles?id=eq.${uid}&select=tier,subscription_status,biz_logo_url,biz_logo_copy_url,biz_logo_copy_source,biz_logo_copied_at`);
  } catch (e) {
    console.error('logo-import: profile lookup failed:', (e as Error).name);
    throw new HttpError('pro_check_failed');
  }
  if (!res.ok) throw new HttpError('pro_check_failed');   // R:pro_lookup_status
  const rows = await res.json().catch(() => null) as Profile[] | null;
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || typeof rows[0] !== 'object') throw new HttpError('pro_check_failed');   // R:pro_rows_shape
  const p = rows[0];
  if (p.tier === 'pro' || p.subscription_status === 'active') return p;
  throw new HttpError('pro_required');   // R:pro_not_pro
}

/* ============================================================
   directAddress: a pasted cloud-drive share link becomes the address of the file itself. Everything else is returned unchanged.
   The HOST is matched exactly (equality on url.hostname, which the URL parser has lower-cased); never "ends with" or "contains".
   ============================================================ */

const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const DRIVE_KEY_RE = /^[A-Za-z0-9_-]{1,100}$/;

export function directAddress(text: string): string {
  let u: URL;
  try { u = new URL(text); } catch { return text; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return text;
  const host = u.hostname;
  const path = u.pathname;
  if (host === 'drive.google.com') {
    if (/^\/drive\/(?:u\/\d+\/)?folders\//.test(path) || /^\/folderview(?:\/|$)/.test(path)) throw new HttpError('folder_link', 'folder_link');   // R:drive_folder
    let id: string | null = null;
    const file = /^\/file\/(?:u\/\d+\/)?d\/([^/]+)(?:\/.*)?$/.exec(path);
    if (file) id = file[1];
    else if (path === '/open' || path === '/uc') id = u.searchParams.get('id');
    if (id === null || !DRIVE_ID_RE.test(id)) return text;   // R:drive_id_strict
    let out = `https://drive.google.com/uc?export=download&id=${id}`;
    const key = u.searchParams.get('resourcekey');
    if (key !== null && DRIVE_KEY_RE.test(key)) out += `&resourcekey=${key}`;   // R:drive_resourcekey
    return out;
  }
  if (host === 'dropbox.com' || host === 'www.dropbox.com') {
    if (path.startsWith('/sh/') || path.startsWith('/scl/fo/')) throw new HttpError('folder_link', 'folder_link');   // R:dropbox_folder
    if (path.startsWith('/s/') || path.startsWith('/scl/fi/')) {
      u.protocol = 'https:';
      u.searchParams.set('dl', '1');   // R:dropbox_dl
      u.searchParams.delete('raw');   // R:dropbox_raw
      return u.toString();
    }
  }
  return text;
}

/* ============================================================
   the address check (3.11): run on the converted address AND on every redirect target
   ============================================================ */

const IPV4_REFUSED: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4], ['255.255.255.255', 32],
];
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.localdomain', '.test', '.invalid'];

export function parseIPv4(text: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!m) return null;
  let n = 0;
  for (let i = 1; i <= 4; i++) { const part = Number(m[i]); if (part > 255) return null; n = n * 256 + part; }
  return n;
}

// Eight 16-bit groups, or null when the text is not a plain IPv6 address (a zone id, a bad group, two "::" ... all null).
export function parseIPv6(text: string): number[] | null {
  if (text.indexOf('%') !== -1 || !/^[0-9a-fA-F:.]+$/.test(text)) return null;
  let t = text;
  let tail: number[] = [];
  const dot = t.lastIndexOf('.');
  if (dot !== -1) {
    const colon = t.lastIndexOf(':');
    const v4 = parseIPv4(t.slice(colon + 1));
    if (v4 === null) return null;
    tail = [Math.floor(v4 / 65536), v4 % 65536];
    t = t.slice(0, colon + 1) + '0:0';   // placeholder groups, replaced below
  }
  const halves = t.split('::');
  if (halves.length > 2) return null;
  const groups = (s: string) => (s === '' ? [] : s.split(':'));
  const head = groups(halves[0]);
  const rear = halves.length === 2 ? groups(halves[1]) : [];
  const all = halves.length === 2 ? [...head, ...rear] : head;
  if (all.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null;
  let words: number[];
  if (halves.length === 2) {
    const missing = 8 - head.length - rear.length;
    if (missing < 1) return null;
    words = [...head.map((g) => parseInt(g, 16)), ...new Array(missing).fill(0), ...rear.map((g) => parseInt(g, 16))];
  } else {
    if (head.length !== 8) return null;
    words = head.map((g) => parseInt(g, 16));
  }
  if (tail.length) { words[6] = tail[0]; words[7] = tail[1]; }
  return words.length === 8 ? words : null;
}

// true only for an address on the public internet. IPv4: a refuse list. IPv6: an allowlist (inside 2000::/3, outside the special blocks).
export function isPublicAddress(text: string): boolean {
  if (text.indexOf(':') === -1) {
    const n = parseIPv4(text);
    if (n === null) return false;   // R:ip_unparsable
    for (const [base, bits] of IPV4_REFUSED) {
      const b = parseIPv4(base) as number;
      const size = Math.pow(2, 32 - bits);
      if (Math.floor(n / size) === Math.floor(b / size)) return false;   // R:ipv4_refused
    }
    return true;
  }
  const w = parseIPv6(text);
  if (w === null) return false;   // R:ip_unparsable
  if ((w[0] >> 13) !== 1) return false;   // R:ipv6_allow_2000_3
  if (w[0] === 0x2001 && w[1] < 0x0200) return false;   // R:ipv6_2001_23
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false;   // R:ipv6_doc
  if (w[0] === 0x2002) return false;   // R:ipv6_6to4
  if (w[0] === 0x3fff && (w[1] >> 12) === 0) return false;   // R:ipv6_3fff
  return true;
}

export interface Checked { href: string; hostname: string }

// Pure part of the check: judge the PARSED parts, never the raw text. Throws bad_address or blocked.
export function checkAddress(urlText: string): Checked {
  if (urlText.length > MAX_ADDRESS_CHARS) throw new HttpError('bad_address', 'bad_address');   // R:address_length
  let u: URL;
  try { u = new URL(urlText); } catch { throw new HttpError('bad_address', 'bad_address'); }
  if (u.protocol !== 'https:') throw new HttpError('bad_address', 'bad_address');   // R:https_only
  if (u.username !== '' || u.password !== '') throw new HttpError('bad_address', 'bad_address');   // R:no_userinfo
  if (u.port !== '') throw new HttpError('bad_address', 'bad_address');   // R:port_443_only
  let host = u.hostname;
  if (host.startsWith('[') || /^[0-9.]+$/.test(host)) throw new HttpError('blocked', 'blocked');   // R:no_ip_literal
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host === 'localhost') throw new HttpError('blocked', 'blocked');   // R:name_localhost
  if (host.indexOf('.') === -1) throw new HttpError('blocked', 'blocked');   // R:name_single_label
  for (const suffix of BLOCKED_SUFFIXES) if (host.endsWith(suffix)) throw new HttpError('blocked', 'blocked');   // R:name_suffix
  if (!/^[a-z0-9.-]+$/.test(host) || host.split('.').some((l) => l === '')) throw new HttpError('blocked', 'blocked');   // R:name_chars
  u.hostname = host;
  u.hash = '';
  return { href: u.href, hostname: host };
}

/* ============================================================
   the one deadline: DNS, connect, headers, every redirect hop and the body
   ============================================================ */

interface Deadline {
  signal: AbortSignal;
  race<T>(p: Promise<T>): Promise<T>;
  expired(): boolean;
  stop(): void;
}

function startDeadline(d: Deps): Deadline {
  const controller = new AbortController();
  let expired = false;
  const timeout = new HttpError('fetch_failed', 'timeout');
  const dead = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(timeout)));
  dead.catch(() => {});   // never an unhandled rejection
  const handle = (d.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms)))(() => { expired = true; controller.abort(); }, FETCH_TIMEOUT_MS);
  return {
    signal: controller.signal,
    race: <T>(p: Promise<T>) => Promise.race([p, dead]) as Promise<T>,   // R:deadline_race
    expired: () => expired,
    stop: () => { (d.clearTimer ?? ((h: unknown) => clearTimeout(h as number)))(handle); },
  };
}

/* ============================================================
   the download
   ============================================================ */

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

async function resolveChecked(d: Deps, dl: Deadline, host: string): Promise<void> {
  let ips: string[];
  try {
    ips = await dl.race(d.resolveHost(host));
  } catch (e) {
    if (e instanceof HttpError) throw e;   // the deadline
    throw new HttpError('fetch_failed', 'dns_unavailable');   // R:dns_fail_closed
  }
  if (!Array.isArray(ips) || ips.length === 0) throw new HttpError('fetch_failed', 'dns_unavailable');   // R:dns_no_answer
  for (const ip of ips) if (typeof ip !== 'string' || !isPublicAddress(ip)) throw new HttpError('blocked', 'blocked');   // R:dns_any_private
}

async function readCapped(res: Response, dl: Deadline): Promise<Uint8Array> {
  const declared = res.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_COPY_BYTES) { await res.body?.cancel().catch(() => {}); throw new HttpError('too_large', 'too_large'); }   // R:content_length_early
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await dl.race(reader.read());
      if (done) break;
      total += value.length;
      if (total > MAX_COPY_BYTES) { await reader.cancel().catch(() => {}); throw new HttpError('too_large', 'too_large'); }   // R:body_cap
      chunks.push(value);
      if (dl.expired()) throw new HttpError('fetch_failed', 'timeout');
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

async function download(d: Deps, startAddress: string, dl: Deadline): Promise<Uint8Array> {
  let address = startAddress;
  let hops = 0;
  for (;;) {
    const checked = checkAddress(address);
    await resolveChecked(d, dl, checked.hostname);
    let res: Response;
    try {
      res = await dl.race(d.fetch(checked.href, {
        method: 'GET',
        redirect: 'manual',   // R:redirect_manual
        headers: { 'User-Agent': 'ChemCalc-LogoImport/1.0 (+https://chemcalc.co)', 'Accept': 'image/png,image/jpeg,image/gif,image/webp,*/*;q=0.5', 'Accept-Encoding': 'identity' },
        signal: dl.signal,
      }));
    } catch (e) {
      if (e instanceof HttpError) throw e;   // the deadline
      throw new HttpError('fetch_failed', 'fetch_refused');
    }
    if (REDIRECTS.has(res.status)) {
      await res.body?.cancel().catch(() => {});
      if (hops >= MAX_REDIRECTS) throw new HttpError('fetch_failed', 'redirect_limit');   // R:redirect_limit
      const location = res.headers.get('location');
      if (!location) throw new HttpError('site_refused', 'site_status');
      try { address = new URL(location, checked.href).href; } catch { throw new HttpError('bad_address', 'bad_address'); }
      hops++;
      continue;
    }
    if (res.status !== 200) { await res.body?.cancel().catch(() => {}); throw new HttpError('site_refused', 'site_status'); }   // R:site_status_200
    return await readCapped(res, dl);
  }
}

/* ============================================================
   the byte check: the type from the first bytes only, the pixel size from the header
   ============================================================ */

export interface ImageInfo { type: 'png' | 'jpeg' | 'gif' | 'webp'; mime: string; ext: string; width: number; height: number }

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) => ((b[i] * 16777216) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]);
const u32le = (b: Uint8Array, i: number) => (b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + (b[i + 3] * 16777216));
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...Array.from(b.subarray(i, i + n)));

function jpegSize(b: Uint8Array): [number, number] | null {
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xFF) return null;
    while (i < b.length && b[i] === 0xFF) i++;   // fill bytes
    const m = b[i];
    i++;
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) continue;   // no length
    if (m === 0xD9 || m === 0xDA) return null;   // end of image / start of scan before a frame header
    if (i + 1 >= b.length) return null;
    const len = u16be(b, i);
    if (len < 2) return null;
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {   // a start-of-frame marker
      if (i + 6 >= b.length) return null;
      return [u16be(b, i + 5), u16be(b, i + 3)];   // [width, height]; the length field sits at i, precision at i+2, height at i+3, width at i+5
    }
    i += len;
  }
  return null;
}

export function inspectImage(b: Uint8Array): ImageInfo {
  if (b.length < 12) throw new HttpError('not_image', 'not_image');   // R:min_bytes
  let type: ImageInfo['type'] | null = null;
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A) type = 'png';
  else if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) type = 'jpeg';
  else if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') type = 'gif';
  else if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') type = 'webp';
  if (type === null) throw new HttpError('not_image', 'not_image');   // R:sniff_type
  let size: [number, number] | null = null;
  if (type === 'png') size = b.length >= 24 ? [u32be(b, 16), u32be(b, 20)] : null;
  else if (type === 'gif') size = b.length >= 10 ? [u16le(b, 6), u16le(b, 8)] : null;
  else if (type === 'jpeg') size = jpegSize(b);
  else if (b.length >= 30) {
    const kind = ascii(b, 12, 4);
    if (kind === 'VP8X') size = [u24le(b, 24) + 1, u24le(b, 27) + 1];
    else if (kind === 'VP8 ') size = [u16le(b, 26) & 0x3FFF, u16le(b, 28) & 0x3FFF];
    else if (kind === 'VP8L' && b[20] === 0x2F) { const bits = u32le(b, 21); size = [(bits & 0x3FFF) + 1, (Math.floor(bits / 16384) & 0x3FFF) + 1]; }
  }
  if (size === null || size[0] < 1 || size[1] < 1) throw new HttpError('not_image', 'not_image');   // R:size_unreadable
  const [width, height] = size;
  if (width > MAX_SIDE_PX || height > MAX_SIDE_PX) throw new HttpError('too_many_pixels', 'too_many_pixels');   // R:max_side
  if (width * height > MAX_PIXELS) throw new HttpError('too_many_pixels', 'too_many_pixels');   // R:max_pixels
  const mime = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[type];
  const ext = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp' }[type];
  return { type, mime, ext, width, height };
}

/* ============================================================
   storage and the profile record
   ============================================================ */

const publicPrefix = (d: Deps, uid: string) => `${d.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${uid}/`;

interface Listed { name: string; created_at?: unknown; updated_at?: unknown }

// every object under <uid>/ (names are relative to the folder). Any failure is storage_failed.
async function listFolder(d: Deps, uid: string): Promise<Listed[]> {
  let res: Response;
  try {
    res = await storage(d, `object/list/${BUCKET}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: `${uid}/`, limit: 1000, offset: 0 }) });
  } catch (e) {
    console.error('logo-import: storage list failed:', (e as Error).name);
    throw new HttpError('storage_failed', 'storage_failed');
  }
  if (!res.ok) throw new HttpError('storage_failed', 'storage_failed');
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows)) throw new HttpError('storage_failed', 'storage_failed');
  return rows.filter((r): r is Listed => !!r && typeof r === 'object' && typeof (r as Listed).name === 'string' && (r as Listed).name !== '' && (r as Listed).name.indexOf('/') === -1);
}

async function deleteObject(d: Deps, uid: string, name: string): Promise<boolean> {
  try {
    const res = await storage(d, `object/${BUCKET}/${uid}/${encodeURIComponent(name)}`, { method: 'DELETE' });
    return res.ok || res.status === 404;
  } catch (e) {
    console.error('logo-import: storage delete failed:', (e as Error).name);
    return false;
  }
}

async function patchProfile(d: Deps, filter: string, columns: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  let res: Response;
  try {
    res = await rest(d, `profiles?${filter}&select=id`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(columns) });
  } catch (e) {
    console.error('logo-import: profile write failed:', (e as Error).name);
    throw new HttpError('db_unavailable', 'db_failed');
  }
  if (!res.ok) throw new HttpError('db_unavailable', 'db_failed');
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows)) throw new HttpError('db_unavailable', 'db_failed');
  return rows;
}

async function sha16(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest.subarray(0, 8)).map((x) => x.toString(16).padStart(2, '0')).join('');
}

/* ============================================================
   step 4: limits (insert-first, so parallel presses cannot all pass)
   ============================================================ */

const counted = (status: unknown) => status === 'started' || status === 'ok' || status === 'failed';

async function insertRow(d: Deps, uid: string): Promise<string> {
  let res: Response;
  try {
    res = await rest(d, 'logo_import_log?select=id', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ user_id: uid, status: 'started' }) });
  } catch (e) {
    console.error('logo-import: log insert failed:', (e as Error).name);
    throw new HttpError('db_unavailable', 'db_failed');
  }
  if (!res.ok) throw new HttpError('db_unavailable', 'db_failed');
  const rows = await res.json().catch(() => null) as Array<{ id?: unknown }> | null;
  const id = Array.isArray(rows) && rows[0] ? rows[0].id : null;
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new HttpError('db_unavailable', 'db_failed');
  return id;
}

async function readRows(d: Deps, query: string): Promise<Array<{ status?: string; created_at?: string }>> {
  let res: Response;
  try {
    res = await rest(d, `logo_import_log?${query}`);
  } catch (e) {
    console.error('logo-import: log read failed:', (e as Error).name);
    throw new HttpError('db_unavailable', 'db_failed');
  }
  if (!res.ok) throw new HttpError('db_unavailable', 'db_failed');
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows)) throw new HttpError('db_unavailable', 'db_failed');
  return rows;
}

// best effort: a failed update leaves the row as it was ('started'), which counts until its window passes (accepted)
async function updateRow(d: Deps, id: string, columns: Record<string, unknown>): Promise<void> {
  try { await rest(d, `logo_import_log?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(columns) }); } catch (e) { console.error('logo-import: log update failed:', (e as Error).name); }
}

interface Ctx { reason: string; rowId: string; logged: boolean; inBytes: number; status: string }

async function admit(d: Deps, uid: string, ctx: Ctx): Promise<void> {
  const now = (d.now ?? Date.now)();
  const rowId = await insertRow(d, uid);   // R:insert_first
  ctx.rowId = rowId;
  ctx.logged = true;   // a log row exists from here on, so handle() prunes the log whatever the outcome
  const mine = await readRows(d, `user_id=eq.${uid}&created_at=gte.${encodeURIComponent(new Date(now - DAY_MS).toISOString())}&status=in.(started,ok,failed)&select=id,status,created_at&order=created_at.desc&limit=${USER_ROWS_READ}`);
  const own = mine.filter((r) => counted(r.status));
  const lastMinute = own.filter((r) => Date.parse(String(r.created_at)) > now - LIMIT_MINUTE_MS).length;
  if (lastMinute > LIMIT_PER_MINUTE) { await updateRow(d, rowId, { status: 'limited', reason: 'limited_minute' }); throw new HttpError('limit', 'limited_minute'); }   // R:limit_minute
  if (own.length > LIMIT_PER_DAY) { await updateRow(d, rowId, { status: 'limited', reason: 'limited_day' }); throw new HttpError('limit_day', 'limited_day'); }   // R:limit_day
}

async function pruneLog(d: Deps): Promise<void> {
  try { await rest(d, `logo_import_log?created_at=lt.${encodeURIComponent(new Date((d.now ?? Date.now)() - RETENTION_DAYS * DAY_MS).toISOString())}`, { method: 'DELETE' }); } catch { /* ignored */ }
}

/* ============================================================
   the work after the profile is read
   ============================================================ */

interface Result { ok: true; status: 'copied' | 'unchanged' | 'removed' | 'none'; copyUrl: string | null; source: string | null }

// an empty address: delete every object, and only then clear the three columns (a failed delete leaves the columns: Sentinel F1)
async function clearCopy(d: Deps, uid: string, profile: Profile): Promise<Result> {
  const objects = await listFolder(d, uid);
  let failed = false;
  for (const o of objects) if (!(await deleteObject(d, uid, o.name))) failed = true;
  if (failed) throw new HttpError('storage_failed', 'storage_failed');   // R:clear_delete_failed
  await patchProfile(d, `id=eq.${uid}`, { biz_logo_copy_url: null, biz_logo_copy_source: null, biz_logo_copied_at: null });
  return { ok: true, status: objects.length > 0 || typeof profile.biz_logo_copy_url === 'string' ? 'removed' : 'none', copyUrl: null, source: null };
}

// the same source within REFRESH_DAYS and the copy object still there (one HEAD, only to our own storage address)
async function stillCopied(d: Deps, uid: string, raw: string, p: Profile): Promise<Result | null> {
  if (typeof p.biz_logo_copy_source !== 'string' || p.biz_logo_copy_source !== raw) return null;   // R:unchanged_same_source
  if (typeof p.biz_logo_copy_url !== 'string' || p.biz_logo_copy_url === '') return null;
  const at = typeof p.biz_logo_copied_at === 'string' ? Date.parse(p.biz_logo_copied_at) : NaN;
  if (!Number.isFinite(at) || (d.now ?? Date.now)() - at >= REFRESH_DAYS * DAY_MS) return null;   // R:unchanged_age
  if (!p.biz_logo_copy_url.startsWith(publicPrefix(d, uid))) return null;   // R:unchanged_prefix
  try {
    const head = await d.fetch(p.biz_logo_copy_url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (head.status !== 200) return null;   // R:unchanged_head
  } catch { return null; }
  return { ok: true, status: 'unchanged', copyUrl: p.biz_logo_copy_url, source: p.biz_logo_copy_source };
}

async function importLogo(d: Deps, uid: string, raw: string, ctx: Ctx): Promise<Result> {
  if (raw.length > MAX_ADDRESS_CHARS) throw new HttpError('bad_address', 'bad_address');   // the stored value (with its spaces) must fit the column
  const address = directAddress(raw.trim());
  const dl = startDeadline(d);
  let bytes: Uint8Array;
  try {
    bytes = await download(d, address, dl);
  } finally {
    dl.stop();
  }
  ctx.inBytes = bytes.length;
  const info = inspectImage(bytes);
  const path = `${uid}/logo-${await sha16(bytes)}.${info.ext}`;
  let up: Response;
  try {
    up = await storage(d, `object/${BUCKET}/${path}`, { method: 'POST', headers: { 'Content-Type': info.mime, 'x-upsert': 'true', 'cache-control': 'max-age=31536000' }, body: bytes });   // R:upload_sniffed_type
  } catch (e) {
    console.error('logo-import: storage upload failed:', (e as Error).name);
    throw new HttpError('storage_failed', 'storage_failed');
  }
  if (!up.ok) throw new HttpError('storage_failed', 'storage_failed');
  const copyUrl = `${d.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`;
  const now = (d.now ?? Date.now)();

  // conditional write: only while the saved address is still exactly the one that was copied (the RAW string, encoded)
  const written = await patchProfile(d, `id=eq.${uid}&biz_logo_url=eq.${encodeURIComponent(raw)}`, { biz_logo_copy_url: copyUrl, biz_logo_copy_source: raw, biz_logo_copied_at: new Date(now).toISOString() });
  if (written.length === 0) {   // R:changed_while_running
    // the user changed or cleared the address meanwhile: remove the object just written, unless the profile now points at it
    let current: string | null = null;
    try {
      const res = await rest(d, `profiles?id=eq.${uid}&select=biz_logo_copy_url`);
      if (res.ok) { const rows = await res.json().catch(() => null) as Array<{ biz_logo_copy_url?: unknown }> | null; if (Array.isArray(rows) && rows.length === 1) current = typeof rows[0]?.biz_logo_copy_url === 'string' ? rows[0].biz_logo_copy_url as string : ''; }
    } catch { /* a failed re-read deletes nothing */ }
    if (current !== null && current !== copyUrl) await deleteObject(d, uid, path.slice(uid.length + 1));   // R:changed_keeps_current
    throw new HttpError('changed', 'changed');
  }

  // prune the folder: every object except the new one and anything younger than PRUNE_SKIP_MS (a parallel import may own it)
  try {
    const keep = path.slice(uid.length + 1);
    for (const o of await listFolder(d, uid)) {
      if (o.name === keep) continue;   // R:prune_keeps_new
      const stamps = [o.created_at, o.updated_at].map((x) => (typeof x === 'string' ? Date.parse(x) : NaN)).filter((x) => Number.isFinite(x));
      if (stamps.length === 0 || stamps.some((x) => now - x < PRUNE_SKIP_MS)) continue;   // R:prune_skips_young
      if (!(await deleteObject(d, uid, o.name))) ctx.reason = 'storage_failed';
    }
  } catch { ctx.reason = 'storage_failed'; }
  return { ok: true, status: 'copied', copyUrl, source: raw };
}

/* ---------- logging: one line per request, only these fields ---------- */

function logLine(d: Deps, outcome: string, code: string, ctx: Ctx): void {
  const line = `logo-import: outcome=${outcome} status=${ctx.status || '-'} in_bytes=${ctx.inBytes} code=${code}${ctx.reason ? ' reason=' + ctx.reason : ''}`;
  const safe = scrub(line, [d.env.SUPABASE_SERVICE_ROLE_KEY, d.env.SUPABASE_ANON_KEY]);
  if (outcome === 'ok') console.log(safe); else console.error(safe);
}

/* ---------- entry ---------- */

export async function handle(req: Request, d: Deps): Promise<Response> {
  const cors = corsHeaders(req, d.allowedOrigins ?? ALLOWED_ORIGINS);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'method', message: ERRORS.method[1] }, cors);   // R:method_post_only

  const ctx: Ctx = { reason: '', rowId: '', logged: false, inBytes: 0, status: '' };
  try {
    if (!d.env.SUPABASE_URL || !d.env.SUPABASE_ANON_KEY || !d.env.SUPABASE_SERVICE_ROLE_KEY) throw new HttpError('config');   // R:config_env

    // 2. identity first, then the ONE read of the caller's row (Pro, the saved address and the copy record). The request body is never read.
    const uid = await verifiedUserId(req, d);
    const profile = await readProfile(d, uid);
    const raw = typeof profile.biz_logo_url === 'string' ? profile.biz_logo_url : '';   // exactly as stored, used for everything below
    let result: Result;

    if (raw.trim() === '') {   // R:empty_means_remove
      result = await clearCopy(d, uid, profile);
    } else {
      const same = await stillCopied(d, uid, raw, profile);
      if (same) {
        result = same;
      } else {
        await admit(d, uid, ctx);
        try {
          result = await importLogo(d, uid, raw, ctx);
        } catch (e) {
          const reason = e instanceof HttpError ? (e.reason || 'db_failed') : 'db_failed';
          await updateRow(d, ctx.rowId, { status: 'failed', reason });
          throw e;
        }
        await updateRow(d, ctx.rowId, { status: 'ok', ...(ctx.reason ? { reason: ctx.reason } : {}) });
      }
    }
    ctx.status = result.status;
    logLine(d, 'ok', 'ok', ctx);
    return reply(200, result, cors);
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.reason && !ctx.reason) ctx.reason = e.reason;
      logLine(d, 'refused', e.code, ctx);
      return reply(e.status, { error: e.code, message: e.message }, cors);
    }
    console.error('logo-import: unexpected error:', scrub((e as Error)?.name, [d.env.SUPABASE_SERVICE_ROLE_KEY]));
    return reply(500, { error: 'internal', message: 'Something went wrong. Please try again.' }, cors);
  } finally {
    // retention: once for every request that wrote a log row, whatever its outcome, before the reply goes out (best effort)
    if (ctx.logged) await pruneLog(d);   // R:prune_call
  }
}
