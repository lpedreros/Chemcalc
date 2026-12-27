/* ============================================================
   lettering-file/handler.ts: request handling for the `lettering-file` Edge Function

   POST { design } answers with the PDF for one piece: cut vinyl or printed vinyl, as the design says. The design is
   the packed value of a design link. The header X-Piece-Size says the piece's width and height in inches.

   POST { measure: [design, ...] }, one to six designs, answers { sizes: [{ width, height, cap, letters }] } in inches,
   from the font files, and makes no PDF.

   Two callers only: another function that sends the service role key, and a signed-in account whose
   app_metadata.role is "owner". Every other request gets 401.

   The font is a .ttf file of the site, read from chemcalc.co first and testing.chemcalc.co second, and used only when
   its SHA-256 is the one below. A verified file is kept in memory.

   Logs carry an error name or a status, never a design or its text. No imports: the file runs unchanged under
   Node for the tests (fetch, the environment, the design reader and the drawing are passed in).
   ============================================================ */

export interface Design { font: { file: string } }
export interface Env { SUPABASE_URL: string; SUPABASE_SERVICE_ROLE_KEY: string }
export interface Drawn { tooWide?: boolean; kind?: string; pdf?: Uint8Array; width: number; height?: number }
export interface Deps {
  env: Env;
  fetch: typeof fetch;
  readDesign: (packed: unknown) => Design | null;
  draw: (font: Uint8Array, design: never) => Promise<Drawn>;
  measure: (font: Uint8Array, design: never) => { width: number; height: number; cap: number; letters: number };
  fonts: Map<string, Uint8Array>;
}

export const ALLOWED_ORIGINS = ['https://chemcalc.co', 'https://www.chemcalc.co', 'https://testing.chemcalc.co'];
export const FONT_BASES = ['https://chemcalc.co/vendor/lettering-fonts/', 'https://testing.chemcalc.co/vendor/lettering-fonts/'];
export const FONT_SHA256: Record<string, string> = {
  'alfa-slab-one-400.ttf': '63fa9d93f6606ac492b6de9482e472d27a10ea2605e21e933c2520f91abcc394',
  'anton-400.ttf': '56ff0da14df67cbdd38d47bd657c7bb65c3defe2af792472c895c21cb1c4e341',
  'archivo-black-400.ttf': '9c72fc8fe10a927b82635ed7c1dc47c82c4ac4ee2a8a5e8a021d157f110aac4c',
  'bebas-neue-400.ttf': '1551a5e5f8c3288fcb62dd7438525748e3e541d58683911392da95883bcbfa4e',
  'cinzel-900.ttf': 'd00b3cc0cfa915ee6aecaf43f5acf8101bbd7efc0067da651d06e2f24cca3100',
  'great-vibes-400.ttf': 'e1a777ab06203038c6eeb1aa5ec9b7ef9205482c6f42718ef9ba80e3679160dd',
  'kaushan-script-400.ttf': '46f75197f045872c088a465721ceb9e687ef165f8e2009860926f3c2a24e9353',
  'lobster-400.ttf': '04588a8ae4f462d861a9f697ff1aa732d7d10799b8db0369f22666f7a6b5fc74',
  'oleo-script-700.ttf': '58d78b11b95bccefe5226d370f70418986ea50cd3bdf2ef52eb75977f4b4d7f9',
  'oswald-700.ttf': 'cdb27368c62c5197d87b5ca6f06900aada0c6a9905f7df25d0dd995e09e47589',
  'pacifico-400.ttf': '6ea2de9d0eda8e4543405cb3e1b44b6a6d9b81fdf39ac5b6331c2c36f1bad269',
  'pirata-one-400.ttf': '008c5734b9775f330681427bee458c1447c57412fcb3e2ee9c5f3210ce7f10d5',
  'playfair-display-800.ttf': 'c54402db0ce21a158d90bbe18afabf630d609e5597c6c2285268e4305b31ee4b',
  'racing-sans-one-400.ttf': '34eb4ab4b1230fc8ae2a0c9d08d0f21f3854e4e48ed580f4055bbeb9d4e0007e',
  'russo-one-400.ttf': '599b20d95ebff4e39cc125cdac17bebc345053bc417d5202dcfc8000f617dac1',
  'yellowtail-400.ttf': '9c34bc6a0b5072a79f62561c8b0e9fb8879209be29765070586b9faca940fd5d',
};
export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_MEASURED = 6;
export const TOO_WIDE = 'This design is wider than 200 in, too wide for one file.';

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Expose-Headers': 'X-Piece-Kind',
    'Access-Control-Max-Age': '7200',
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function reply(status: number, message: string, cors: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: message }), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// Compares two strings in a time that does not depend on where they differ.
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

async function allowed(req: Request, d: Deps): Promise<boolean> {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
  if (!token) return false;
  if (same(token, d.env.SUPABASE_SERVICE_ROLE_KEY)) return true;
  try {
    const res = await d.fetch(`${d.env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: d.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const user = await res.json() as { app_metadata?: { role?: unknown } } | null;
    return user?.app_metadata?.role === 'owner';
  } catch (e) {
    console.error('lettering-file: sign-in check failed:', (e as Error).name);
    return false;
  }
}

async function fontBytes(d: Deps, file: string): Promise<Uint8Array | null> {
  const kept = d.fonts.get(file);
  if (kept) return kept;
  for (const base of FONT_BASES) {
    try {
      const res = await d.fetch(base + file, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      if (hex !== FONT_SHA256[file]) { console.error('lettering-file: font does not match:', file); continue; }
      d.fonts.set(file, bytes);
      return bytes;
    } catch (e) {
      console.error('lettering-file: font not read:', (e as Error).name);
    }
  }
  return null;
}

// The size of each design of a list.
async function measured(d: Deps, list: unknown, cors: Record<string, string>): Promise<Response> {
  const designs = Array.isArray(list) && list.length >= 1 && list.length <= MAX_MEASURED ? list.map((x) => d.readDesign(x)) : [];
  if (!designs.length || designs.some((x) => !x)) return reply(400, 'This design cannot be read.', cors);
  const sizes: unknown[] = [];
  for (const design of designs as Design[]) {
    const font = await fontBytes(d, design.font.file);
    if (!font) return reply(502, 'The font file could not be read.', cors);
    try {
      sizes.push(d.measure(font, design as never));
    } catch (e) {
      console.error('lettering-file: measuring failed:', (e as Error).name);
      return reply(500, 'The design could not be measured.', cors);
    }
  }
  return new Response(JSON.stringify({ sizes }), { status: 200, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, 'Method not allowed', cors);
  if (!d.env.SUPABASE_URL || !d.env.SUPABASE_SERVICE_ROLE_KEY) return reply(503, 'Service unavailable', cors);
  if (!(await allowed(req, d))) return reply(401, 'Not allowed', cors);

  let body: { design?: unknown; measure?: unknown } | null = null;
  try {
    const text = await req.text();
    if (text.length <= MAX_BODY_BYTES) body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (body?.measure !== undefined) return measured(d, body.measure, cors);
  const design = body ? d.readDesign(body.design) : null;
  if (!design) return reply(400, 'This design cannot be read.', cors);

  const font = await fontBytes(d, design.font.file);
  if (!font) return reply(502, 'The font file could not be read.', cors);
  try {
    const drawn = await d.draw(font, design as never);
    if (drawn.tooWide || !drawn.pdf) return reply(422, TOO_WIDE, cors);
    return new Response(drawn.pdf as unknown as BodyInit, {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Piece-Kind': String(drawn.kind), 'X-Piece-Size': `${drawn.width.toFixed(2)} x ${Number(drawn.height).toFixed(2)}` },
    });
  } catch (e) {
    console.error('lettering-file: drawing failed:', (e as Error).name);
    return reply(500, 'The file could not be made.', cors);
  }
}
