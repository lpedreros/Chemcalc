"""Browser checks for the Add to Trello client of Stage 3: the REAL auth.js, estimate.js and trello.js run in headless Chrome/Edge
against a fake Supabase client that records every call. Nothing touches Supabase, Cloudflare or Trello; nobody signs in.

    python tools/verify/estimate_snapshot_browser_check.py p1      before/after print, server-side acceptance files, leak text, nothing changed on screen
    python tools/verify/estimate_snapshot_browser_check.py flow    the client flow: popup, guard, failure question, logo cases, file names, call counts
    python tools/verify/estimate_snapshot_browser_check.py s4      the blank-space print rule: nearly full last page, before and after, three views
    python tools/verify/estimate_snapshot_browser_check.py chat    fast: saved chat history never reaches the snapshot (every view), a missing popup cancels
    python tools/verify/estimate_snapshot_browser_check.py shrink    a logo over the server cap is drawn smaller (PNG stays PNG, others become JPEG on white), omitted when it cannot fit; the snapshot passes the real handler
    python tools/verify/estimate_snapshot_browser_check.py unfixed the same pages built by the Stage 3 trello.js WITHOUT the chat rule (git show 005cc90): the chat leaks (proves the tests bite)

Options (environment):
    ESTIMATE_BOOTSTRAP_CSS  path of bootstrap 5.3.0 bootstrap.min.css (the page's CDN link is served from it; no network needed)
    ESTIMATE_QA_JSON        path of a real QA estimate (collectEstimateData shape); without it a built-in estimate is used
    ESTIMATE_LOGO           path of a JPEG/PNG logo for the Pro fixtures; without it a tiny built-in PNG is used
    ESTIMATE_TRELLO_JS      path of a trello.js to serve instead of the file in testing/ (the mutation run uses it)
    ESTIMATE_CHAT_FIRST_ONLY  1 = the chat mode uses only the first fixture (faster, for the mutation run)
    ESTIMATE_SNAP_OUT       folder where p1 writes the snapshots and the two PDFs of every case (for the server test and for Leo)
    ESTIMATE_CSS_BEFORE     path of the style.css WITHOUT the blank-space rule (s4); default: git show HEAD:testing/style.css of the file

Stdlib plus pypdf. One DevTools browser at a time (port 9372, shared with save_in_place_check.py). Exit code 0 only if every check passes.
"""
import base64, hashlib, http.server, io, json, os, re, shutil, subprocess, sys, tempfile, threading, time, urllib.parse, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import SITE  # noqa: E402
import save_in_place_check as base  # noqa: E402
from save_in_place_check import WS, USER, PRO  # noqa: E402

try:
    import pypdf
except ImportError:  # pragma: no cover
    raise SystemExit("pypdf is needed (pip install pypdf)")

env = os.environ.get
OUT = Path(env("ESTIMATE_SNAP_OUT", "")) if env("ESTIMATE_SNAP_OUT") else None
results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + label + ((" -- " + str(detail)) if not ok and detail != "" else ""), flush=True)


# ---- tiny images (valid files, served as application/octet-stream to prove the client sniffs the bytes) ----------------------
PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
JPEG_B64 = "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="
GIF_B64 = "R0lGODlhAQABAAAAACw="
WEBP_B64 = "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="
SVG_BYTES = b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'


def logo_bytes(kind):
    if kind == "png": return base64.b64decode(PNG_B64)
    if kind == "jpeg": return base64.b64decode(JPEG_B64)
    if kind == "gif": return base64.b64decode(GIF_B64)
    if kind == "webp": return base64.b64decode(WEBP_B64)
    if kind == "svg": return SVG_BYTES
    if kind == "big": return base64.b64decode(PNG_B64)[:20] + b"\0" * 400000   # PNG header, 400,000 bytes: the data URI is over the cap
    if kind == "real":
        p = env("ESTIMATE_LOGO")
        return Path(p).read_bytes() if p else base64.b64decode(PNG_B64)
    raise KeyError(kind)


# ---- the site server: the real testing/ folder, plus a local Bootstrap, no web fonts, snapshot files and logo variants -----------
class Site(http.server.SimpleHTTPRequestHandler):
    snaps = {}          # '/__snap/<n>.html' -> bytes
    css_override = None  # bytes served as /style.css instead of the file (s4)
    js_override = None   # bytes served as /trello.js instead of the file (mutation run, unfixed mode)

    def __init__(self, *a, **k): super().__init__(*a, directory=str(SITE), **k)
    def log_message(self, *a): pass
    def end_headers(self): self.send_header("Cache-Control", "no-store"); super().end_headers()

    def _send(self, code, body, ctype):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path in Site.snaps: return self._send(200, Site.snaps[u.path], "text/html; charset=utf-8")
        if u.path == "/__bootstrap.css":
            p = env("ESTIMATE_BOOTSTRAP_CSS")
            return self._send(200, Path(p).read_bytes(), "text/css") if p else self._send(404, b"", "text/plain")
        if u.path == "/__logo":
            kind = urllib.parse.parse_qs(u.query).get("k", ["real"])[0]
            if kind == "fail": return self._send(404, b"no", "text/plain")
            return self._send(200, logo_bytes(kind), "application/octet-stream")
        if u.path == "/trello.js" and Site.js_override is not None: return self._send(200, Site.js_override, "application/javascript")
        if u.path == "/style.css" and Site.css_override is not None: return self._send(200, Site.css_override, "text/css")
        if u.path in ("/estimate.html", "/"):
            html = (Path(SITE) / "estimate.html").read_text(encoding="utf-8")
            html = re.sub(r'<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>', "", html)                  # print fonts are the same in both runs: no web fonts
            if env("ESTIMATE_BOOTSTRAP_CSS"): html = html.replace("https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css", "/__bootstrap.css")
            return self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")
        return super().do_GET()


# ---- fixtures: estimate data in the shape collectEstimateData() returns / loadDraft() takes -----------------------------------
def qa_estimate():
    p = env("ESTIMATE_QA_JSON")
    if p: return json.loads(Path(p).read_text(encoding="utf-8"))
    return gen(4, 8, 12, name="Hull refinish and gelcoat")


def gen(tasks, mats, scope_lines, name="Hull refinish", company="Atlantic Marine", scope_extra="", first="Andrew", last="Lafrinere"):
    return {
        "tier": "pro", "estimateNumber": "TE-20261204-0001", "estimateDate": "12/04/2026", "estimateValidUntil": "12/14/2026", "hourlyRate": "100", "estimateName": name,
        "clientCompany": company, "clientFirst": first, "clientLast": last, "clientPhone": "555-0100", "clientEmail": "andrew@example.test",
        "boatYear": "2024", "boatMake": "Sportsman", "boatModel": "232", "boatName": "Found Joy", "boatNumber": "SY061", "boatHIN": "SMNFS101F425",
        "scopeNotes": "\n".join("%d. Repair the gelcoat on the port side and polish the hull to a high gloss." % (i + 1) for i in range(scope_lines)) + scope_extra,
        "materialsMarkup": 40,
        "materials": [{"name": "Test Resin %d" % (i + 1), "cost": 123.45 + i, "markup": 37, "qty": 2, "source": "wm", "affKey": None} for i in range(mats)],
        "tasks": [{"name": "Gelcoat repair %d" % (i + 1), "scope": "Fair and fill the chip. Sand to 400 grit and re-spray.",
                   "rows": [{"name": "Sand", "hours": 2.5}, {"name": "Spray", "hours": 1}, {"name": "Buff", "hours": 1.5}]} for i in range(tasks)],
        "grandTotal": 0,
    }


def fixtures():
    qa = qa_estimate()
    long_names = json.loads(json.dumps(qa))
    for i, m in enumerate(long_names.get("materials", [])):
        m["name"] = "Custom marine-grade vinyl ester barrier coat, two-part, thinned 10 percent, job-specific colour match %d" % (i + 1)
    pnl = gen(3, 4, 6, name='P&L "Quote" <draft> \'A\' ', company="P&L Marine Services, Inc.",
              scope_extra="\n7. Café & Bar fit-out — “quoted” at 5 < 6 > 3 and 100% done.", first="Zoë", last="O'Neil")
    return [
        {"id": "qa_logo", "data": qa, "logo": "real"},
        {"id": "qa_nologo", "data": qa, "logo": ""},
        {"id": "long_names", "data": long_names, "logo": "real"},
        {"id": "p20_itemized", "data": gen(50, 110, 120), "logo": "real"},
        {"id": "pnl_special_chars", "data": pnl, "logo": "png"},
    ]


# ---- the fake Supabase client (the save_in_place_check one, with the Edge Function calls made configurable) -----------------------
FAKE = r"""
(() => {
  const cfg = __CFG__;
  const st = window.__mock = { user: cfg.user, profile: cfg.profile, rows: [], data: {}, calls: [], next: 1, cards: 0, pdfCalls: [], pdfMode: { kind: 'ok' }, keepHtml: false, attachFail: false, timers: [] };
  window.__errs = [];
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
  window.__alerts = []; window.__confirms = []; window.__confirmAnswer = true;
  window.alert = m => { window.__alerts.push(String(m)); };
  window.confirm = m => { window.__confirms.push(String(m)); return window.__confirmAnswer; };
  const session = () => st.user ? { user: st.user, access_token: 't', expires_at: 4102444800 } : null;
  function query(table) {
    const q = { table, op: 'select', filters: [], payload: null, single: false };
    const api = {
      select() { return api; }, eq(k, v) { q.filters.push([k, v]); return api; }, not() { return api; }, order() { return api; }, limit() { return api; },
      single() { q.single = true; return api; },
      insert(p) { q.op = 'insert'; q.payload = p; return api; }, update(p) { q.op = 'update'; q.payload = p; return api; }, delete() { q.op = 'delete'; return api; },
      then(res, rej) { return Promise.resolve().then(() => run(q)).then(res, rej); }
    };
    return api;
  }
  function run(q) {
    st.calls.push({ table: q.table, op: q.op, payload: q.payload && q.op !== 'select' ? Object.keys(q.payload) : null, filters: q.filters });
    if (q.table === 'profiles') return { data: st.profile, error: null };
    if (q.table !== 'estimates') return { data: q.single ? null : [], error: null };
    if (q.op === 'insert') { const row = Object.assign({ id: 'new-' + (st.next++) }, q.payload); return { data: q.single ? row : [row], error: null }; }
    if (q.op === 'update') return { data: [Object.assign({ id: (q.filters.find(a => a[0] === 'id') || [])[1] }, q.payload)], error: null };
    return { data: [], error: null };
  }
  const httpError = (status, body) => ({ data: null, error: { message: 'Edge Function returned a non-2xx status code', name: 'FunctionsHttpError', context: { status, json: async () => { if (body === undefined) throw new SyntaxError('not json'); return body; } } } });
  async function pdfAnswer(o) {
    const m = st.pdfMode;
    if (m.kind === 'ok') return { data: { pdfBase64: 'JVBERi0xLjQK', pages: 2, bytes: 9 }, error: null };
    if (m.kind === 'http') return httpError(m.status, m.body);
    if (m.kind === 'network') return { data: null, error: { message: 'Failed to send a request to the Edge Function', name: 'FunctionsFetchError', context: { name: 'TypeError', message: 'Failed to fetch' } } };
    if (m.kind === 'throw') throw new Error('boom');
    if (m.kind === 'hang') return await new Promise(res => { const s = o.signal; const fire = () => res({ data: null, error: { message: 'aborted', name: 'FunctionsFetchError', context: { name: 'AbortError' } } }); if (s.aborted) fire(); else s.addEventListener('abort', fire); });
    if (m.kind === 'bad') return { data: { nope: 1 }, error: null };
    return { data: null, error: null };
  }
  const client = {
    auth: { getSession: async () => ({ data: { session: session() }, error: null }), getUser: async () => ({ data: { user: st.user }, error: null }),
            onAuthStateChange: cb => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({ error: null }) },
    from: query,
    functions: { invoke: async (name, o) => {
      const body = (o && o.body) || {};
      if (name === 'estimate-pdf') {
        st.pdfCalls.push({ keys: Object.keys(body).sort().join(','), view: body.view, htmlBytes: new TextEncoder().encode(String(body.html)).length, html: st.keepHtml ? body.html : undefined, hasSignal: !!(o && o.signal) });
        st.calls.push({ table: 'fn:estimate-pdf', op: 'invoke', payload: { view: body.view } });
        return await pdfAnswer(o);
      }
      const p = Object.assign({}, body); if (p.pdfBase64) p.pdfBase64 = 'len:' + p.pdfBase64.length;
      st.calls.push({ table: 'fn:' + name, op: 'invoke', payload: p });
      if (body.action === 'card') { st.cards++; return { data: { card: { id: 'card-' + st.cards } }, error: null }; }
      if (body.action === 'attach') return st.attachFail ? httpError(500, { error: 'attach boom' }) : { data: { ok: true }, error: null };
      return { data: {}, error: null };
    } },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }) }) }
  };
  Object.defineProperty(window, 'supabase', { configurable: true, get() { return { createClient: () => client }; }, set() {} });
})();
"""


class PrintUnavailable(RuntimeError):
    pass


class Browser2(base.Browser):
    def print_pdf(self, ws=None):
        for attempt in range(6):   # headless Edge sometimes answers "Printing is not available" right after a page loads
            try:
                r = (ws or self.ws).call("Page.printToPDF", {"printBackground": False, "preferCSSPageSize": True, "transferMode": "ReturnAsBase64"})
                return base64.b64decode(r["data"])
            except RuntimeError as e:
                if "not available" not in str(e): raise
                if attempt == 5: raise PrintUnavailable(str(e))
                (ws or self.ws).call("Page.bringToFront"); time.sleep(1.5)

    def new_tab(self):
        req = urllib.request.Request("http://127.0.0.1:%d/json/new?about:blank" % base.PORT, method="PUT")
        t = json.load(urllib.request.urlopen(req, timeout=10))
        ws = WS(t["webSocketDebuggerUrl"])
        for m in ("Page.enable", "Runtime.enable"): ws.call(m)
        ws.call("Emulation.setDeviceMetricsOverride", {"width": 1280, "height": 900, "deviceScaleFactor": 1, "mobile": False})
        return ws, t["id"]


def pdf_info(data):
    r = pypdf.PdfReader(io.BytesIO(data))
    pages = [(p.extract_text() or "") for p in r.pages]
    norm = re.sub(r"\s+", " ", " ".join(pages)).strip()
    return len(pages), norm


class Env:
    def __init__(self):
        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        self.url = "http://127.0.0.1:%d" % self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.br = Browser2(); self.ws = self.br.ws

    def page(self, fx, pro=True, chat=False):
        cfg = {"user": USER, "profile": PRO if pro else base.FREE}
        seed = ("try { sessionStorage.setItem('chatbot_history', %s); sessionStorage.setItem('chemcalc_user_tier', 'pro'); } catch (e) {}\n" % json.dumps(json.dumps(chat_history()))) if chat else ""
        self.br.open(self.url + "/estimate.html", seed + FAKE.replace("__CFG__", json.dumps(cfg)))
        logo = ("%s/__logo?k=%s" % (self.url, fx["logo"])) if fx.get("logo") else ""
        self.br.ev("window.loadBusinessInfo = () => ({ name: 'Business Name test', tagline: 'Test Tagline', phone: '1234567890', email: 'testing@testing.com', website: '', address: '', prefix: 'TST', logoUrl: %s, customTerms: '' }); 1" % json.dumps(logo))
        self.br.ev("loadDraft(%s); 1" % json.dumps(fx["data"])); time.sleep(0.8)
        self.br.ev("_trelloConnected = true; _trelloListId = 'L1'; _trelloListName = 'List'; _trelloBoardName = 'Board'; 1")
        if chat:   # the real chatbot.js restores the saved messages 1 to 2.5 s after load: wait for it, the test is about a page that HAS the chat
            for _ in range(100):
                if self.br.ev("(document.getElementById('chatbot-messages') || { textContent: '' }).textContent.indexOf('Markup %') !== -1"): break
                time.sleep(0.1)
            else: raise RuntimeError("the saved chat history was not restored by chatbot.js")

    def restart(self):
        try: self.br.close()
        except Exception: pass
        time.sleep(4)
        self.br = Browser2(); self.ws = self.br.ws

    def close(self):
        try: self.br.close()
        finally: self.srv.shutdown()


def settle(env_, fmt):
    env_.br.ev("setFormat(%s); document.body.classList.add('pro-user'); document.body.classList.remove('free-user'); if (%s) setView('customer'); populatePrintHeader(); syncAllPrintMirrors(); 1" % (json.dumps(fmt), "true" if fmt == "summary" else "false"))
    time.sleep(0.4)


# ---- the Pro chatbot: saved history in the exact format testing/chatbot.js writes (saveHistory: [{cls, html}] under 'chatbot_history') ----
def chat_history():
    esc = lambda t: t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return [
        {"cls": "chatbot-message user-message", "html": "<p>" + esc("Quote for Maria Delgado, phone 555-867-5309, hull blister repair on her sloop") + "</p>"},
        {"cls": "chatbot-message bot-message", "html": "<p>" + esc("Blisters need grinding, drying and an epoxy barrier coat.") + "</p>"},
        {"cls": "chatbot-message user-message", "html": "<p>" + esc("Where do I set Markup % and see the gross profit?") + "</p>"},
        {"cls": "chatbot-message bot-message", "html": "<p>" + esc("These might help:") + "</p><div class=\"chatbot-section-title\">&#x1F6E0; Recommended Products:</div><div class=\"chatbot-products\"><div class=\"chatbot-product-item\">"
                                                       "<a href=\"https://www.amazon.com/dp/B000TEST1?tag=chemcalc-20\" target=\"_blank\" rel=\"noopener noreferrer\">West System epoxy kit</a></div></div>"
                                                       "<p class=\"amazon-disclosure-note\">As an Amazon Associate I earn from qualifying purchases.</p>"},
    ]


CHAT_SEEDS = ["Maria Delgado", "555-867-5309", "Markup %", "gross profit", "West System epoxy kit", "B000TEST1", "blister"]
KIDS_JS = "Array.from(document.body.children).map(e => [e.tagName.toLowerCase(), e.id || '', String(e.getAttribute('class') || ''), (e.textContent || '').trim().length])"


def odd_body_children(kids):
    # allowed direct children of body in a snapshot: the print header, the estimate container, and any empty container or svg
    return [k for k in kids if not ((k[0] == "div" and "print-header-block" in k[2].split()) or (k[0] == "main" and "est-container" in k[2].split()) or k[3] == 0)]


def chat_checks(tag, html, before, after, kids, view="summary"):
    bare = strip_style(html)
    seeds = [x for x in CHAT_SEEDS if not (view == "internal" and x in ("Markup %", "gross profit"))]   # the Internal Copy itself legitimately shows these two phrases (its Markup % column)
    found = [x for x in seeds if x in html]
    check("S3a %s: no chat node (id or class) in the snapshot markup and none of the %d seeded chat texts anywhere in it" % (tag, len(seeds)), "chatbot" not in bare.lower() and not found, [found, bare.lower().count("chatbot")])
    odd = odd_body_children(kids)
    check("S3b %s: direct children of body are only print header, estimate container, or empty %s" % (tag, [(k[0], k[1] or k[2][:20], k[3]) for k in kids]), not odd, odd)
    check("S3e %s: after the build the live page still has the chat block with its 4 messages, same size, same scroll" % tag,
          before["chat"] == after["chat"] and before["chat"][0] is True and before["chat"][1] == 4 and before["scroll"] == after["scroll"], [before["chat"], after["chat"]])


def popup_missing(envx):
    br = envx.br
    fx = {"id": "qa_logo", "data": gen(3, 5, 6), "logo": "png"}
    for view in ("itemized", "internal"):
        envx.page(fx)
        br.ev("window.__mock.keepHtml = true; window.__confirms.length = 0; window.__alerts.length = 0; window.__confirmAnswer = true; 1")
        br.ev("setFormat(%s); 1" % json.dumps(view)); time.sleep(0.3)
        br.ev("document.getElementById('trelloPdfChoiceModal').remove(); 1")
        direct = br.ev("_pdfAskView(%s).then(v => v === null)" % json.dumps(view), True)
        br.ev("window.__p = addToTrello(); 1"); br.ev("window.__p", True)
        calls = br.ev("window.__mock.calls")
        saves = len([c for c in calls if c["table"] == "estimates" and c["op"] in ("insert", "update") and c["payload"] and "estimate_data" in c["payload"]])
        fn_calls = [c for c in calls if c["table"] == "fn:trello"]
        pdfs = br.ev("window.__mock.pdfCalls")
        busy = br.ev("[window._trelloAddBusy, document.getElementById('addToTrelloBtn').disabled]")
        check("S4 %s with the popup element missing: _pdfAskView resolves null; nothing saved, rendered or created; guard released" % view,
              direct is True and saves == 0 and not pdfs and not fn_calls and busy == [False, False], [direct, saves, len(pdfs), len(fn_calls), busy])
    envx.page(fx)   # the Summary view needs no choice, so the missing popup changes nothing there
    br.ev("window.__mock.keepHtml = true; setFormat('summary'); document.getElementById('trelloPdfChoiceModal').remove(); window.__p = addToTrello(); 1"); br.ev("window.__p", True)
    calls = br.ev("window.__mock.calls")
    check("S4 summary with the popup element missing: still one PDF request and one card", len(br.ev("window.__mock.pdfCalls")) == 1 and len([c for c in calls if c["table"] == "fn:trello" and c["payload"].get("action") == "card"]) == 1)


def run_chat():
    envx = Env()
    try:
        fxs = fixtures()[:1] if env("ESTIMATE_CHAT_FIRST_ONLY") else fixtures()
        for fx in fxs:
            for T in ("summary", "itemized", "internal"):
                envx.page(fx, chat=True)
                settle(envx, T)
                envx.br.ev("window.scrollTo({ top: 120, behavior: 'instant' }); 1"); time.sleep(0.3)
                before = envx.br.ev(STATE_JS)
                envx.br.ev("(async () => { window.__snap = await _snapBuild(%s, collectEstimateData()); return 1; })()" % json.dumps(T), True)
                after = envx.br.ev(STATE_JS)
                html = envx.br.ev("window.__snap.html")
                Site.snaps["/__snap/chat.html"] = html.encode("utf-8")
                ws2, tid = envx.br.new_tab()
                ws2.call("Page.navigate", {"url": envx.url + "/__snap/chat.html"}); ws2.wait_event("Page.loadEventFired")
                kids = ws2.call("Runtime.evaluate", {"expression": KIDS_JS, "returnByValue": True})["result"]["value"]
                ws2.s.close(); urllib.request.urlopen("http://127.0.0.1:%d/json/close/%s" % (base.PORT, tid), timeout=5).read()
                chat_checks("%s %s" % (fx["id"], T), html, before, after, kids, T)
        popup_missing(envx)
    finally:
        envx.close()


def run_unfixed():
    sha = "005cc9026163a2757c85d0ccac214d6d0132b43f"
    Site.js_override = subprocess.run(["git", "show", sha + ":testing/trello.js"], capture_output=True, check=True, cwd=str(Path(__file__).resolve().parents[2])).stdout
    envx = Env()
    try:
        for fx in fixtures():
            for T in ("summary", "itemized", "internal"):
                envx.page(fx, chat=True)
                settle(envx, T)
                envx.br.ev("(async () => { window.__snap = await _snapBuild(%s, collectEstimateData()); return 1; })()" % json.dumps(T), True)
                html = envx.br.ev("window.__snap.html")
                found = [x for x in CHAT_SEEDS if x in html and not (T == "internal" and x in ("Markup %", "gross profit"))]
                if OUT:
                    (OUT / "unfixed").mkdir(parents=True, exist_ok=True)
                    (OUT / "unfixed" / ("snap_%s_%s_from_%s.html" % (fx["id"], T, T))).write_bytes(html.encode("utf-8"))
                check("UNFIXED %s %s (trello.js of %s): the chat block IS in the snapshot, with %d of the seeded texts, so the S3 checks bite" % (fx["id"], T, sha[:7], len(found)), "chemcalc-chatbot" in strip_style(html) and len(found) >= 5, found)
    finally:
        envx.close()


STATE_JS = """(() => {
  const els = Array.from(document.querySelectorAll('*'));
  return { body: document.body.className, html: document.documentElement.className, dnone: els.map(e => e.classList.contains('d-none') ? 1 : 0).join(''),
    values: Array.from(document.querySelectorAll('input, textarea, select')).map(e => (e.type === 'checkbox' ? String(e.checked) : e.value)).join('|'),
    chat: [!!document.getElementById('chemcalc-chatbot'), document.querySelectorAll('#chatbot-messages .chatbot-message').length, (document.getElementById('chatbot-messages') || { innerHTML: '' }).innerHTML.length],
    scroll: [window.scrollX, window.scrollY], fmt: [window.currentFormat, window.currentPrintStyle], n: els.length };
})()"""

LEAK_RE = re.compile(r'(col-cost|col-markup|col-retail|markup-control|markup-input|cost-input|markup-row-input|internal-summary|internal-label|internalSummary(?!Full)|sumCostMaterials|grossProfit|marginPct|materialsMarkup)')
def strip_style(h): return re.sub(r'<style>.*?</style>', '', h, flags=re.S)   # the server's leak check reads elements, not stylesheet text


FORBIDDEN_TEXT = ["wholesale", "markup", "gross profit", "margin", "your cost"]


def run_p1():
    envx = Env()
    rows, outcome = [], []
    try:
        for fx in fixtures():
            for T in ("summary", "itemized", "internal"):
                for F in ([T] if T == "internal" else [T, "internal"]):
                    for attempt in range(8):   # headless Edge now and then refuses to print for a whole browser session: start a fresh browser and redo this case
                        try:
                            envx.page(fx, chat=True)
                            settle(envx, T)
                            n_before, text_before = pdf_info(envx.br.print_pdf())
                            pdf_orig = envx.br.print_pdf()
                            # build the snapshot while the page shows F, then print the snapshot in a second tab
                            envx.br.ev("setFormat(%s); 1" % json.dumps(F)); time.sleep(0.3)
                            before = envx.br.ev(STATE_JS)
                            envx.br.ev("window.scrollTo({ top: 120, behavior: 'instant' }); 1"); time.sleep(0.3); before = envx.br.ev(STATE_JS)   # Bootstrap's smooth scrolling would still be moving
                            snap = envx.br.ev("(async () => { const s = await _snapBuild(%s, collectEstimateData()); window.__snap = s; return { bytes: s.bytes, ms: s.ms, logoNote: s.logoNote, counts: s.counts }; })()" % json.dumps(T), True)
                            after = envx.br.ev(STATE_JS)
                            html = envx.br.ev("window.__snap.html")
                            name = "%s_%s_from_%s" % (fx["id"], T, F)
                            path = "/__snap/%s.html" % name
                            Site.snaps[path] = html.encode("utf-8")
                            ws2, tid = envx.br.new_tab()
                            ws2.call("Page.navigate", {"url": envx.url + path}); ws2.wait_event("Page.loadEventFired"); time.sleep(0.5)
                            pdf_snap = envx.br.print_pdf(ws2)
                            kids = ws2.call("Runtime.evaluate", {"expression": KIDS_JS, "returnByValue": True})["result"]["value"]
                            n_after, text_after = pdf_info(pdf_snap)
                            ws2.s.close()
                            urllib.request.urlopen("http://127.0.0.1:%d/json/close/%s" % (base.PORT, tid), timeout=5).read()
                            same_state = before == after
                            same_text = text_before == text_after
                            rows.append((fx["id"], T, F, n_before, n_after, same_text, snap["bytes"], snap["ms"], same_state, snap["logoNote"]))
                            check("P1 %s %s (built from %s): pages %d -> %d, text identical %s" % (fx["id"], T, F, n_before, n_after, same_text), n_before == n_after and same_text,
                                  "" if same_text else [text_before[:200], text_after[:200]])
                            chat_checks("P1 %s %s (built from %s)" % (fx["id"], T, F), html, before, after, kids, T)
                            check("P5 %s %s (built from %s): classes, d-none states, form values and scroll unchanged" % (fx["id"], T, F), same_state, [k for k in before if before[k] != after[k]])
                            if OUT:
                                OUT.mkdir(parents=True, exist_ok=True)
                                (OUT / ("snap_%s.html" % name)).write_bytes(html.encode("utf-8"))
                                (OUT / ("original_%s.pdf" % name)).write_bytes(pdf_orig)
                                (OUT / ("snapshot_%s.pdf" % name)).write_bytes(pdf_snap)
                            if T != "internal" and fx["id"] in ("qa_logo", "qa_nologo"):
                                leaks = sorted(set(LEAK_RE.findall(strip_style(html))))
                                low = text_after.lower()
                                words = [w for w in FORBIDDEN_TEXT if w in low]
                                check("P4 %s %s (from %s): no leak class or id in the snapshot, none of %s in the printed text" % (fx["id"], T, F, FORBIDDEN_TEXT), not leaks and not words, [leaks, words])
                            break
                        except PrintUnavailable:
                            if attempt == 7: raise
                            envx.restart()
        print("\nP1 table (fixture, view, built from, pages before, pages after, text identical, snapshot bytes, build ms, screen unchanged, logo note)")
        for r in rows: print("  " + " | ".join(str(x) for x in r))
        # the dirty case: the page as it is, without the client's cleaning, must still be refused (node test P3 does it against the real handler)
    finally:
        envx.close()


def run_flow():
    envx = Env()
    br = envx.br
    fx = {"id": "qa_logo", "data": gen(3, 5, 6), "logo": "png"}
    est_ins = lambda: len([c for c in br.ev("window.__mock.calls") if c["table"] == "estimates" and c["op"] in ("insert", "update") and c["payload"] and "estimate_data" in c["payload"]])
    fn = lambda action=None: [c for c in br.ev("window.__mock.calls") if c["table"] == "fn:trello" and (action is None or c["payload"].get("action") == action)]
    pdf_calls = lambda: br.ev("window.__mock.pdfCalls")
    def reset(view="summary", pro=True, logo="png", mode=None, data=None):
        f = {"id": "x", "data": data or fx["data"], "logo": logo}
        envx.page(f, pro)
        br.ev("window.__mock.keepHtml = true; window.__confirms.length = 0; window.__alerts.length = 0; window.__confirmAnswer = true; 1")
        if mode: br.ev("window.__mock.pdfMode = %s; 1" % json.dumps(mode))
        br.ev("setFormat(%s); 1" % json.dumps(view)); time.sleep(0.3)
    def press(): br.ev("window.__p = addToTrello(); 1")
    def finish():
        br.ev("window.__p", True)
    def popup_open(): return br.ev("getComputedStyle(document.getElementById('trelloPdfChoiceModal')).display") == "flex"
    def wait_popup(n=40):
        for _ in range(n):
            if popup_open(): return True
            time.sleep(0.1)
        return False
    def buttons(): return br.ev("Array.from(document.querySelectorAll('#trelloPdfChoiceButtons button')).map(b => b.textContent)")
    def click_btn(label): br.ev("Array.from(document.querySelectorAll('#trelloPdfChoiceButtons button')).find(b => b.textContent === %s).click(); 1" % json.dumps(label))
    def busy(): return br.ev("[window._trelloAddBusy, document.getElementById('addToTrelloBtn').disabled, document.getElementById('addToTrelloBtn').textContent]")
    try:
        print("=== C6: the popup per view, the exact wording ===")
        reset("summary"); press(); finish()
        check("C6 Summary: no popup, one PDF request, one card, one attach", not popup_open() and len(pdf_calls()) == 1 and len(fn("card")) == 1 and len(fn("attach")) == 1, [len(pdf_calls()), len(fn("card")), len(fn("attach"))])
        check("C6 ...the PDF request carries exactly the keys view and html, view summary, with an abort signal", pdf_calls()[0]["keys"] == "html,view" and pdf_calls()[0]["view"] == "summary" and pdf_calls()[0]["hasSignal"], pdf_calls()[0]["keys"])
        reset("itemized"); press(); ok = wait_popup()
        check("C6 Itemized: popup shows exactly Attach Itemized (current view) / Attach Summary instead / Cancel, no red sentence", ok and buttons() == ["Attach Itemized (current view)", "Attach Summary instead", "Cancel"]
              and br.ev("document.getElementById('trelloPdfChoiceWarning').style.display") == "none", buttons())
        click_btn("Cancel"); finish()
        reset("internal"); press(); ok = wait_popup()
        warn = br.ev("document.getElementById('trelloPdfChoiceWarning').textContent")
        check("C6 Internal: Attach Internal Copy (current view) / Attach Itemized instead / Attach Summary instead / Cancel", ok and buttons() == ["Attach Internal Copy (current view)", "Attach Itemized instead", "Attach Summary instead", "Cancel"], buttons())
        check("C6 ...and exactly the red sentence directly above the buttons", warn == "This copy shows your wholesale cost and markup for every material. Everyone on the Trello board can read the card."
              and br.ev("getComputedStyle(document.getElementById('trelloPdfChoiceWarning')).color") == "rgb(192, 57, 43)"
              and br.ev("document.getElementById('trelloPdfChoiceWarning').nextElementSibling.id") == "trelloPdfChoiceButtons", warn)
        click_btn("Cancel"); finish()

        print("=== C2: Cancel, the X, the overlay and Escape make nothing ===")
        for view in ("itemized", "internal"):
            for how in ("Cancel", "X", "overlay", "Escape"):
                reset(view); press(); wait_popup()
                if how == "Cancel": click_btn("Cancel")
                elif how == "X": br.ev("document.getElementById('trelloPdfChoiceClose').click(); 1")
                elif how == "overlay": br.ev("document.getElementById('trelloPdfChoiceModal').dispatchEvent(new MouseEvent('click', { bubbles: true })); 1")
                else: br.ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1")
                finish()
                check("C2 %s, %s: no save, no render, no card, popup closed, guard released" % (view, how), est_ins() == 0 and not pdf_calls() and not fn() and not popup_open() and busy()[0] is False and busy()[1] is False,
                      [est_ins(), len(pdf_calls()), len(fn()), busy()])

        print("=== C2b: the popup element is missing: cancel, never attach ===")
        popup_missing(envx)

        print("=== C1: double press, guard released after every way out ===")
        reset("summary"); br.ev("window.__p = addToTrello(); window.__p2 = addToTrello(); 1"); b = busy(); finish()
        check("C1 double press: one render, one card, one attach; button disabled with its text changed while busy", len(pdf_calls()) == 1 and len(fn("card")) == 1 and len(fn("attach")) == 1 and b[0] is True and b[1] is True and b[2] != "\U0001F4CB Add to Trello", [len(pdf_calls()), len(fn("card")), b])
        check("C1 ...guard released after success, button back as it was", busy()[0] is False and busy()[1] is False and "Add to Trello" in busy()[2], busy())
        reset("itemized"); br.ev("window.__p = addToTrello(); window.__p2 = addToTrello(); 1"); wait_popup(); click_btn("Cancel"); finish()
        press(); wait_popup(); b2 = popup_open(); click_btn("Attach Itemized (current view)"); finish()
        check("C1 guard released after Cancel (the next press works): popup again, then one card", b2 and len(fn("card")) == 1 and len(pdf_calls()) == 1, [b2, len(fn("card")), len(pdf_calls())])
        reset("summary", mode={"kind": "http", "status": 503, "body": {"error": "busy", "message": "PDF making is busy. Please try again in a minute."}}); br.ev("window.__confirmAnswer = false; 1"); press(); finish()
        check("C1 guard released after a failure answered No", busy()[0] is False and busy()[1] is False, busy())
        reset("summary"); br.ev("window._snapBuild = async () => { throw new Error('thrown'); }; window.__confirmAnswer = false; 1"); press(); finish()
        check("C1 guard released after a thrown build error", busy()[0] is False and busy()[1] is False and len(br.ev("window.__confirms")) == 1, busy())
        reset("summary"); br.ev("window.estimateTitle = () => { throw new Error('no title'); }; 1"); press(); finish()
        check("C1 guard released after an error thrown outside the PDF step", busy()[0] is False and busy()[1] is False and br.ev("window.__alerts").__len__() == 1 and not fn("card"), [busy(), br.ev("window.__alerts")])

        print("=== C3, C9: the render fails: the question, with the right reason; Yes = card only, No = nothing ===")
        cases = [
            ("503 busy", {"kind": "http", "status": 503, "body": {"error": "busy", "message": "PDF making is busy. Please try again in a minute."}}, "pdf making is busy. please try again in a minute"),
            ("503 busy_today", {"kind": "http", "status": 503, "body": {"error": "busy_today", "message": "PDF making is busy for today. Try again tomorrow, or create the card without the PDF."}}, "busy for today"),
            ("502", {"kind": "http", "status": 502, "body": {"error": "render_failed", "message": "Could not make the PDF. Please try again."}}, "could not make the pdf"),
            ("429 limit", {"kind": "http", "status": 429, "body": {"error": "limit", "message": "Too many PDFs just now. Wait a minute and try again."}}, "too many pdfs"),
            ("422 leak_check", {"kind": "http", "status": 422, "body": {"error": "leak_check", "message": "The estimate page contains internal figures that must not be in this view."}}, "gross profit"),
            ("413", {"kind": "http", "status": 413, "body": {"error": "too_large", "message": "That request is too large."}}, "too large"),
            ("401", {"kind": "http", "status": 401, "body": {"error": "unauthorized", "message": "Please sign in again to make the PDF."}}, "sign in again"),
            ("400", {"kind": "http", "status": 400, "body": {"error": "unsafe_html", "message": "The estimate page contains something that cannot be printed safely."}}, "cannot be printed safely"),
            ("network error", {"kind": "network"}, "no connection"),
            ("trello-shaped { error: text }", {"kind": "http", "status": 500, "body": {"error": "Something odd happened https://secret.example/x?token=abc"}}, "something odd happened"),
            ("non-JSON gateway answer", {"kind": "http", "status": 502}, "not available"),
            ("a thrown error", {"kind": "throw"}, "no connection"),
            ("an answer without a PDF", {"kind": "bad"}, "no file"),
        ]
        for label, mode, want in cases:
            for answer in (True, False):
                reset("summary", mode=mode); br.ev("window.__confirmAnswer = %s; 1" % ("true" if answer else "false")); press(); finish()
                conf = br.ev("window.__confirms")
                shown = (conf[0] if conf else "").lower()
                ok_q = len(conf) == 1 and conf[0].startswith("The PDF could not be made (") and conf[0].endswith("). Create the Trello card without it?") and want in shown and "http" not in shown and "token" not in shown
                if answer:
                    ok = ok_q and len(fn("card")) == 1 and not fn("attach") and br.ev("window.__alerts")[-1] == 'Card added to Trello: "List" on "Board", without a PDF.' and len(pdf_calls()) == 1
                else:
                    ok = ok_q and not fn("card") and not fn("attach") and est_ins() == 1 and not br.ev("window.__alerts")
                check("C3/C9 %s, answered %s: question %r; %s" % (label, "Yes" if answer else "No", conf[0] if conf else None, "one card, no attach, final text" if answer else "no card (the estimate stays saved)"), ok, [conf, len(fn("card")), br.ev("window.__alerts")])

        print("=== C4: the 130 s abort ===")
        reset("summary", mode={"kind": "hang"})
        br.ev("window.__realST = window.setTimeout; window.__abortMs = null; window.setTimeout = function (f, ms) { if (ms === 130000) { window.__abortMs = ms; return window.__realST(f, 0); } return window.__realST.apply(window, arguments); }; window.__confirmAnswer = false; 1")
        press(); finish()
        conf = br.ev("window.__confirms")
        check("C4 hung request: aborted by the 130000 ms timer, the same question with 'it took too long', one render call, no card", br.ev("window.__abortMs") == 130000 and len(conf) == 1 and "it took too long" in conf[0] and len(pdf_calls()) == 1 and not fn("card"), [br.ev("window.__abortMs"), conf])

        print("=== C5: the attach fails after the card exists ===")
        reset("summary"); br.ev("window.__mock.attachFail = true; 1"); press(); finish()
        al = br.ev("window.__alerts")
        check("C5 attach fails: today's alert, exactly one card, one attach, no retry, no question", len(fn("card")) == 1 and len(fn("attach")) == 1 and len(al) == 1 and al[0].startswith('Card added to Trello: "List" on "Board", but the estimate PDF could not be attached (attach boom). Print the estimate to PDF') and not br.ev("window.__confirms"), al)

        print("=== C7: file names follow the attached view ===")
        names = {}
        for page_view, choose, label in (("summary", None, ""), ("itemized", "Attach Itemized (current view)", "Itemized"), ("itemized", "Attach Summary instead", ""), ("internal", "Attach Internal Copy (current view)", "Internal"),
                                         ("internal", "Attach Itemized instead", "Itemized"), ("internal", "Attach Summary instead", "")):
            reset(page_view); press()
            if choose: wait_popup(); click_btn(choose)
            finish()
            att = fn("attach")
            want = br.ev("estimateFileName(collectEstimateData(), %s)" % json.dumps(label))
            sent_view = pdf_calls()[0]["view"] if pdf_calls() else None
            check("C7 page on %s, choice %r: file name %r, view %s sent" % (page_view, choose, att[0]["payload"]["filename"] if att else None, sent_view), len(att) == 1 and att[0]["payload"]["filename"] == want
                  and sent_view == {"": "summary", "Itemized": "itemized", "Internal": "internal"}[label], [att, want, sent_view])
            names[(page_view, label)] = want
        check("C7 the three names differ: no suffix, ' (Itemized).pdf', ' (Internal).pdf'", names[("summary", "")].endswith(".pdf") and names[("itemized", "Itemized")].endswith(" (Itemized).pdf") and names[("internal", "Internal")].endswith(" (Internal).pdf"), names)

        print("=== C8: the logo ===")
        for kind in ("png", "jpeg", "gif", "webp"):
            reset("summary", logo=kind); press(); finish()
            html = pdf_calls()[0]["html"]
            m = re.search(r'<img[^>]*id="printLogoImg"[^>]*src="(data:image/[a-z]+;base64,[^"]*)"|<img[^>]*src="(data:image/[a-z]+;base64,[^"]*)"[^>]*id="printLogoImg"', html)
            src = (m.group(1) or m.group(2)) if m else ""
            check("C8 %s served as application/octet-stream: embedded as data:image/%s;base64, no logo sentence" % (kind, kind), src.startswith("data:image/%s;base64," % kind) and br.ev("window.__alerts")[-1] == 'Card added to Trello: "List" on "Board", with the estimate PDF attached.', [src[:40], br.ev("window.__alerts")])
        for kind, why in (("svg", "the image is not a PNG, JPEG, GIF or WebP"), ("fail", "the image could not be loaded"), ("big", "the image is too large")):
            reset("summary", logo=kind); press(); finish()
            html = pdf_calls()[0]["html"]
            al = br.ev("window.__alerts")
            check("C8 %s: no img in the snapshot, the PDF still made and attached, the sentence says why" % kind, "printLogoImg" not in html and len(fn("attach")) == 1 and al[-1] == 'Card added to Trello: "List" on "Board", with the estimate PDF attached. Your logo could not be included in the PDF (%s).' % why, al)
        reset("summary", logo=""); press(); finish()
        check("C8 no logo set: no img element, no sentence", "printLogoImg" not in pdf_calls()[0]["html"] and br.ev("window.__alerts")[-1] == 'Card added to Trello: "List" on "Board", with the estimate PDF attached.', br.ev("window.__alerts"))

        print("=== C10: too large, and a thrown build error: the question, the server is not called ===")
        big = gen(3, 5, 6, scope_extra="\n" + ("x" * 90 + " ") * 30000)
        reset("summary", data=big); br.ev("window.__confirmAnswer = false; 1"); press(); finish()
        conf = br.ev("window.__confirms")
        check("C10 snapshot over 2,500,000 bytes: the question says the page is too large, the function is not called", len(conf) == 1 and "too large" in conf[0] and not pdf_calls() and not fn("card"), [conf, len(pdf_calls())])
        reset("summary"); br.ev("window._snapCollectCss = async () => { throw new Error('css failed'); }; window.__confirmAnswer = false; 1"); press(); finish()
        conf = br.ev("window.__confirms")
        check("C10 a thrown build error: the same question, the function is not called", len(conf) == 1 and conf[0].startswith("The PDF could not be made (") and not pdf_calls() and not fn("card"), [conf, len(pdf_calls())])

        print("=== C11: the 'instead' choices build the requested view ===")
        reset("internal"); press(); wait_popup(); click_btn("Attach Summary instead"); finish()
        h = pdf_calls()[0]["html"]
        leaks = sorted(set(LEAK_RE.findall(strip_style(h))))
        low = re.sub(r"<style>.*?</style>", "", h, flags=re.S).lower()
        check("C11 Summary built from an Internal page: view summary, print-summary body, no leak class or id, no cost words anywhere in the markup", pdf_calls()[0]["view"] == "summary" and "print-summary" in h and "print-internal" not in h.split("<body")[1].split(">")[0] and not leaks
              and not any(w in low for w in ("wholesale", "gross profit", "markup %", "your cost")), [leaks])
        reset("internal"); press(); wait_popup(); click_btn("Attach Itemized instead"); finish()
        h = pdf_calls()[0]["html"]
        check("C11 Itemized built from an Internal page: view itemized, print-itemized body, no leak class or id", pdf_calls()[0]["view"] == "itemized" and "print-itemized" in h and not sorted(set(LEAK_RE.findall(strip_style(h)))), sorted(set(LEAK_RE.findall(strip_style(h)))))
    finally:
        envx.close()


def run_s4():
    """The blank-space rule: a fixture whose last page is nearly full prints with an extra blank page without the rule and without it with the rule."""
    before_css = env("ESTIMATE_CSS_BEFORE")
    if not before_css:
        raise SystemExit("set ESTIMATE_CSS_BEFORE to the style.css without the rule (git show <commit before>:testing/style.css)")
    css_before = Path(before_css).read_bytes()
    css_after = (Path(SITE) / "style.css").read_bytes()
    envx = Env()
    try:
        def pages_for(css, data, view):
            Site.css_override = css
            for attempt in range(8):
                try:
                    envx.page({"id": "s4", "data": data, "logo": "png"})
                    settle(envx, view)
                    return pdf_info(envx.br.print_pdf())
                except PrintUnavailable:
                    if attempt == 7: raise
                    envx.restart()
        print("=== S4: scanning the scope text for a nearly full last page (itemized) ===")
        found = None
        for k in range(0, 45):
            data = gen(2, 6, k)
            nb, tb = pages_for(css_before, data, "itemized")
            na, ta = pages_for(css_after, data, "itemized")
            print("   scope lines %2d: before the rule %d pages, after %d" % (k, nb, na), flush=True)
            if nb == na + 1:
                found = (k, nb, na, tb, ta); break
        check("S4 a nearly-full-last-page fixture exists: before the rule N+1 pages, after N", found is not None, "none found")
        if found:
            k, nb, na, tb, ta = found
            print("   witness: %d scope lines, %d pages before, %d after; the extra last page holds text: %r" % (k, nb, na, re.sub(r"\s+", " ", tb)[-60:]))
        for fxd in fixtures()[:1]:
            for view in ("summary", "itemized", "internal"):
                nb2, tb2 = pages_for(css_before, fxd["data"], view)
                na2, ta2 = pages_for(css_after, fxd["data"], view)
                check("S4 QA %s: pages %d -> %d, text identical" % (view, nb2, na2), nb2 == na2 and tb2 == ta2)
    finally:
        Site.css_override = None
        envx.close()


# ---- T6: a logo over the server's cap is drawn smaller in the browser (the real createImageBitmap, canvas and trello.js) --------------------------
SHRINK_JS = r"""
(() => {
  window.__rng = (s) => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  window.__stash = {};
  window.__bytes = async (w, h, paint, type, q) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); paint(x, w, h);
    const b = await new Promise((r) => c.toBlob(r, type, q)); return new Uint8Array(await b.arrayBuffer());
  };
  // gentle noise on a gradient; mode 'clear' leaves the left half fully transparent; mode 'random' is pure noise (cannot be shrunk under the cap)
  window.__paint = (amp, seed, mode) => (x, w, h) => {
    const img = x.createImageData(w, h), r = __rng(seed);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = (j * w + i) * 4;
      if (mode === 'clear' && i < w / 2) { img.data[o + 3] = 0; continue; }
      if (mode === 'random') { img.data[o] = r() * 256; img.data[o + 1] = r() * 256; img.data[o + 2] = r() * 256; img.data[o + 3] = 255; continue; }
      const n = () => (r() * 2 - 1) * amp;
      img.data[o] = Math.max(0, Math.min(255, (i * 255 / w) + n())); img.data[o + 1] = Math.max(0, Math.min(255, (j * 255 / h) + n())); img.data[o + 2] = Math.max(0, Math.min(255, 128 + n())); img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
  };
  window.__uriLen = (kind, bytes) => ('data:image/' + kind + ';base64,').length + Math.ceil(bytes.length / 3) * 4;
  // find a picture whose data address is between 400,001 and 660,000 characters
  window.__fit = async (name, type, kind, q, mode) => {
    for (const [w, h] of [[1800, 600], [2400, 800], [3000, 1000], [3600, 1200]]) for (const amp of [0.04, 0.06, 0.09, 0.13, 0.18, 0.25, 0.33, 0.42, 0.52, 0.65, 0.8, 1, 1.3, 1.7, 2.2, 3, 4, 6, 9, 14, 22, 35, 60, 100, 160, 255]) {
      const b = await __bytes(w, h, __paint(amp, 7, mode), type, q), len = __uriLen(kind, b);
      if (len > 400000 && len <= 660000) { __stash[name] = b; return { name, w, h, amp, len, bytes: b.length }; }
      if (len > 660000) break;
    }
    return null;
  };
  window.__gif = (w, h) => {
    const out = []; const push = (...a) => { for (const v of a) out.push(v); };
    push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8, 0xF7, 0, 0);
    for (let i = 0; i < 256; i++) push(i, i, i);
    push(0x21, 0xF9, 4, 0x01, 0, 0, 0, 0);           // graphic control: index 0 is transparent
    push(0x2C, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 8);
    const bits = []; let acc = 0, n = 0;
    const code = (c) => { acc |= c << n; n += 9; while (n >= 8) { bits.push(acc & 255); acc >>= 8; n -= 8; } };
    let count = 0; code(256);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      code(i < w / 2 ? 0 : (i + j) & 255);
      if (++count === 254) { code(256); count = 0; }
    }
    code(257); if (n > 0) bits.push(acc & 255);
    for (let i = 0; i < bits.length; i += 255) { const part = bits.slice(i, i + 255); push(part.length); for (const v of part) out.push(v); }
    push(0, 0x3B);
    return new Uint8Array(out);
  };
  // a square noise PNG whose shrink stops at a given side (900, 600 or 400): scanned by amplitude, the bigger the noise the smaller the side that fits
  window.__scan = async () => {
    const found = {};
    for (const amp of [0.3, 0.5, 0.7, 1, 1.3, 1.7, 2.2, 3, 4, 5, 6.5, 8, 10, 13, 17, 22, 30, 40, 55, 75, 100, 140, 200]) {
      const b = await __bytes(1800, 1800, __paint(amp, 11, 'opaque'), 'image/png');
      if (__uriLen('png', b) <= 400000) continue;
      __stash.probe = b; const r = await __shrinkRun('probe', false);
      const side = r.omit ? 0 : Math.max(r.w, r.h);
      if (!found[side]) { found[side] = { amp, len: __uriLen('png', b), side }; __stash['png_side' + side] = b; }
      if (side === 0) break;
    }
    return found;
  };
  // what the browser's own encoder makes of the same picture drawn the same way (white first, JPEG 0.85): the shrink must produce exactly that
  window.__expectJpegLen = async (name, w, h) => {
    const bmp = await createImageBitmap(new Blob([__stash[name]], { type: 'image/gif' }));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); x.drawImage(bmp, 0, 0, w, h);
    const b = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85))).arrayBuffer());
    return __uriLen('jpeg', b);
  };
  window.__origFetch = window.fetch;
  window.fetch = (u, o) => { const m = /^https:\/\/fake\.test\/(.+)$/.exec(String(u)); return m && __stash[m[1]] ? Promise.resolve(new Response(__stash[m[1]], { status: 200 })) : __origFetch(u, o); };
  window.__look = async (src) => {
    const kind = (/^data:image\/(\w+);/.exec(src) || [])[1] || null;
    if (!kind) return { kind: null };
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const px = (a, b) => Array.from(x.getImageData(a, b, 1, 1).data);
    return { kind, len: src.length, w: img.naturalWidth, h: img.naturalHeight, left: px(3, 3), right: px(c.width - 4, c.height - 4) };
  };
  window.__shrinkRun = async (name, asDataUri) => {
    let input = 'https://fake.test/' + name;
    if (asDataUri) { const b = __stash[name]; let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); input = 'data:application/octet-stream;base64,' + btoa(s); }
    const r = await _snapLogo(input);
    if (r.src) return Object.assign({ omit: null }, await __look(r.src));
    return { omit: r.omit || null, none: !!r.none };
  };
  return 1;
})()
"""


def run_shrink():
    envx = Env(); br = envx.br
    CAP = 400000
    try:
        envx.page({"id": "shrink", "data": gen(3, 5, 6), "logo": ""}, True)
        br.ev(SHRINK_JS)
        br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": ["https://*"]})   # every outside address is refused: nothing here needs the network
        print("=== T6: the logo shrink ===")
        # 1. a wide PNG with gentle noise: over the cap, but its 900-pixel version fits
        fit = br.ev("__fit('png_big', 'image/png', 'png', undefined, 'opaque')", True)
        check("T6 fixture: a PNG whose data address is between 400,001 and 660,000 characters exists", bool(fit), fit)
        if fit:
            print("   fixture PNG %dx%d (noise amplitude %d): data address %d characters" % (fit["w"], fit["h"], fit["amp"], fit["len"]))
            for via, flag in (("a fetched address", False), ("a pasted data address", True)):
                r = br.ev("__shrinkRun('png_big', %s)" % ("true" if flag else "false"), True)
                print("   shrunk (%s): %s %dx%d, data address %s characters (before %d)" % (via, r.get("kind"), r.get("w", 0), r.get("h", 0), r.get("len"), fit["len"]))
                check("T6 PNG over the cap (%s) comes back as a PNG under the cap" % via, r.get("kind") == "png" and r["len"] <= CAP, r)
                check("T6 ...longest side 900, same aspect ratio (%s)" % via, max(r["w"], r["h"]) == 900 and abs(r["w"] / r["h"] - fit["w"] / fit["h"]) < 0.01, r)
        # 2. a transparent PNG keeps its transparency
        fit2 = None
        for _ in range(1):
            fit2 = br.ev("__fit('png_clear', 'image/png', 'png', undefined, 'clear')", True)
        check("T6 fixture: a PNG with a transparent left half over the cap exists", bool(fit2), fit2)
        if fit2:
            r = br.ev("__shrinkRun('png_clear', false)", True)
            print("   transparent PNG %dx%d: data address %d -> %s characters; left pixel %s, right pixel %s" % (fit2["w"], fit2["h"], fit2["len"], r.get("len"), r.get("left"), r.get("right")))
            check("T6 a transparent PNG stays PNG, under the cap, with alpha 0 where it was transparent and 255 where it was not", r.get("kind") == "png" and r["len"] <= CAP and r["left"][3] == 0 and r["right"][3] == 255, r)
        # 3. JPEG and WebP from the browser's own encoder, a GIF built here, all over the cap: they come back as JPEG, white where transparent
        fj = br.ev("__fit('jpeg_big', 'image/jpeg', 'jpeg', 0.97, 'opaque')", True)
        check("T6 fixture: a JPEG over the cap exists", bool(fj), fj)
        if fj:
            r = br.ev("__shrinkRun('jpeg_big', false)", True)
            print("   JPEG %dx%d: data address %d -> %s characters, %s" % (fj["w"], fj["h"], fj["len"], r.get("len"), r.get("kind")))
            check("T6 a JPEG over the cap comes back as a JPEG under the cap", r.get("kind") == "jpeg" and r["len"] <= CAP, r)
        fw = br.ev("__fit('webp_big', 'image/webp', 'webp', 1, 'clear')", True)
        check("T6 fixture: a WebP with a transparent left half over the cap exists", bool(fw), fw)
        if fw:
            r = br.ev("__shrinkRun('webp_big', false)", True)
            print("   WebP %dx%d: data address %d -> %s characters, %s; left pixel %s" % (fw["w"], fw["h"], fw["len"], r.get("len"), r.get("kind"), r.get("left")))
            check("T6 a WebP over the cap comes back as a JPEG under the cap, white where it was transparent", r.get("kind") == "jpeg" and r["len"] <= CAP and min(r["left"][:3]) >= 250, r)
        g = br.ev("(() => { __stash.gif_big = __gif(600, 500); return { bytes: __stash.gif_big.length, len: __uriLen('gif', __stash.gif_big) }; })()")
        check("T6 fixture: a GIF over the cap exists", g["len"] > CAP, g)
        r = br.ev("__shrinkRun('gif_big', false)", True)
        print("   GIF 600x500: data address %d -> %s characters, %s; left pixel %s" % (g["len"], r.get("len"), r.get("kind"), r.get("left")))
        check("T6 a GIF over the cap comes back as a JPEG under the cap, white where it was transparent", r.get("kind") == "jpeg" and r["len"] <= CAP and min(r["left"][:3]) >= 250, r)
        check("T6 ...a picture smaller than the target is never enlarged (600 x 500 stays 600 x 500)", (r.get("w"), r.get("h")) == (600, 500), r)
        expect = br.ev("__expectJpegLen('gif_big', 600, 500)", True)
        check("T6 ...encoded as JPEG at quality 0.85 (same length as the browser's own 0.85 encoding of the same picture)", r.get("len") == expect, (r.get("len"), expect))
        # 3b. the three sizes: a picture that fits at 600 but not at 900, and one that fits at 400 but not at 600
        found = br.ev("__scan()", True)
        print("   scan of square noise PNGs (1800 x 1800): %s" % json.dumps(found))
        for side in ("600", "400"):
            check("T6 fixture: a PNG over the cap that only fits at %s pixels exists" % side, side in found, found)
            if side in found:
                r = br.ev("__shrinkRun('png_side%s', false)" % side, True)
                print("   PNG that needs %s pixels: data address %d -> %s characters" % (side, found[side]["len"], r.get("len")))
                check("T6 ...it comes back as a PNG, longest side %s, under the cap" % side, r.get("kind") == "png" and max(r["w"], r["h"]) == int(side) and r["len"] <= CAP, r)
        # 4. a picture that cannot get under the cap even at 400 pixels, and a corrupt file: the existing sentence, no exception
        br.ev("(async () => { const b = await __bytes(1800, 1800, __paint(0, 3, 'random'), 'image/png'); __stash.noise = b; return b.length; })()", True)
        r = br.ev("__shrinkRun('noise', false)", True)
        check("T6 a noise picture that cannot fit even at 400 pixels is omitted with the existing sentence", r.get("omit") == "the image is too large", r)
        br.ev("(() => { const b = new Uint8Array(450000); b.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]); const r = __rng(5); for (let i = 8; i < b.length; i++) b[i] = r() * 256; __stash.corrupt = b; return 1; })()")
        for flag in ("false", "true"):
            try: r = br.ev("__shrinkRun('corrupt', %s)" % flag, True)
            except RuntimeError as e: r = {"omit": "EXCEPTION: " + str(e)[:120]}   # an exception escaping the shrink is a failed check, not a crashed run
            check("T6 a corrupt file (%s) returns an omit, not an exception" % ("pasted" if flag == "true" else "fetched"), r.get("omit") == "the image is too large", r)
        # 5. the live page is untouched by a build that shrinks, and the snapshot is accepted by the real handler
        if fit:
            # the header logo loads from a local address made from the picture's own bytes, so no request leaves the page
            br.ev("window.__logoLocal = URL.createObjectURL(new Blob([__stash.png_big], { type: 'image/png' })); 1")
            br.ev("window.loadBusinessInfo = () => ({ name: 'Business Name test', tagline: 'Test Tagline', phone: '1234567890', email: 'testing@testing.com', website: '', address: '', prefix: 'TST', logoUrl: window.__logoLocal, customTerms: '' }); 1")
            br.ev("populatePrintHeader(); 1")
            br.ev("(async () => { await _snapBuild('summary', collectEstimateData()); return 1; })()", True)   # a first build settles the page (header, mirrors); the second must change nothing
            before = br.ev("document.documentElement.outerHTML.length")
            s = br.ev("(async () => { const s = await _snapBuild('summary', collectEstimateData()); window.__snap = s; return { note: s.logoNote, len: s.html.length }; })()", True)
            after = br.ev("document.documentElement.outerHTML.length")
            html = br.ev("window.__snap.html")
            imgs = re.findall(r'<img[^>]*\bsrc="(data:image/[a-z]+;base64,[A-Za-z0-9+/=]+)"', html)
            print("   snapshot: %d bytes, %d embedded image(s), logo note %r" % (s["len"], len(imgs), s["note"]))
            check("T6 the snapshot holds an <img> with a data address under the cap and no logo note", len(imgs) == 1 and len(imgs[0]) <= CAP and not s["note"], [len(i) for i in imgs])
            check("T7 the build left the live page untouched", before == after, (before, after))
            out = Path(env("ESTIMATE_SNAP_OUT") or tempfile.mkdtemp(prefix="shrink-snap-")) / "shrink"
            out.mkdir(parents=True, exist_ok=True)
            (out / "snap_shrunk_logo_summary_from_estimate.html").write_text(html, encoding="utf-8")
            node = shutil.which("node") or "node"
            p = subprocess.run([node, "--test", str(Path(__file__).resolve().parent / "estimate_snapshot_server_accept.test.mjs")], env=dict(os.environ, ESTIMATE_SNAP_SHRINK=str(out)), capture_output=True, text=True, encoding="utf-8")
            ok = p.returncode == 0 and "SKIPPED: ESTIMATE_SNAP_SHRINK" not in (p.stdout + p.stderr)
            check("T6 the real handler.ts accepts the shrunk snapshot (200) and refuses it dirty", ok, (p.stdout + p.stderr)[-600:])
        errs = br.ev("window.__errs")
        check("T6 no page error", not errs, errs)
    finally:
        envx.close()


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "p1"
    if env("ESTIMATE_TRELLO_JS"): Site.js_override = Path(env("ESTIMATE_TRELLO_JS")).read_bytes()
    {"p1": run_p1, "flow": run_flow, "s4": run_s4, "chat": run_chat, "unfixed": run_unfixed, "shrink": run_shrink}[which]()
    print("\n%d of %d checks passed" % (sum(results), len(results)))
    sys.exit(0 if all(results) else 1)
