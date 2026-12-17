"""The real hosted Supabase library, with only the network faked.

    python tools/verify/supabase_library_check.py              checks (exit 1 on any failure)
    python tools/verify/supabase_library_check.py --json FILE  also write every request the site made, to compare two trees

Runs the pages in headless Chrome/Edge (extensions off) with the library the site ships. `fetch` is replaced before any
script runs: every request to the Supabase project is answered here and recorded; nothing is sent anywhere. Covers the
version that runs, sign-in state on every page that loads the library, Related Products, the History list, save in place,
the Trello call, Email Me with its analytics rows, sign in, and sign out with and without a reachable server.
CHEMCALC_SITE points it at another tree (CHEMCALC_LIBRARY_VERSION sets the version expected there). DevTools port 9378.
"""
import sys
sys.dont_write_bytecode = True
import base64, http.server, json, os, re, sys, threading, time, urllib.parse

import save_in_place_check as sip
from batch_1212_check import BLOCK, B8_DATA
from common import REPO, SITE

sip.PORT = 9378
HOST = "rnrzjlfpwxzomupnxikt.supabase.co"
VERSION = os.environ.get("CHEMCALC_LIBRARY_VERSION") or json.loads((REPO / "package.json").read_text(encoding="utf-8"))["dependencies"]["@supabase/supabase-js"]
PAGES = sorted(p.stem for p in SITE.glob("*.html") if re.search(r'<script src="/vendor/supabase-js[^"]*/supabase\.js">', p.read_text(encoding="utf-8", errors="replace")))
KEY = "sb-%s-auth-token" % HOST.split(".")[0]


def b64(d):
    return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")


USER = dict(sip.USER, aud="authenticated", role="authenticated", created_at="2026-01-01T00:00:00Z", user_metadata={})
SESSION = {"access_token": "%s.%s.c2ln" % (b64({"alg": "HS256", "typ": "JWT"}), b64({"sub": USER["id"], "role": "authenticated", "exp": 4102444800, "aal": "aal1", "session_id": "s1"})),
           "refresh_token": "test-refresh", "token_type": "bearer", "expires_in": 3600, "expires_at": 4102444800, "user": USER}
MATERIALS = [{"id": k, "aff_key": k, "name": "Link " + k, "url": "https://example.invalid/" + k, "tags": v, "grit": None} for k, v in B8_DATA.items()]
ROWS = [{"id": "E1", "estimate_number": "TE-20261007-1078", "estimate_name": "", "customer_first": "Ada", "customer_last": "Lovelace", "boat_make": "Robalo", "boat_model": "R246",
         "grand_total": 3070, "created_at": "2026-10-07T12:00:00Z", "status": "draft", "trello_card_id": None}]

FAKE = r"""
(() => {
  const cfg = %s;
  if (window.top !== window) return;
  window.__net = []; window.__errs = []; window.__alerts = [];
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
  window.alert = m => window.__alerts.push(String(m)); window.confirm = () => true; window.print = () => {};
  if (cfg.signedIn && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem(cfg.key, JSON.stringify(cfg.session)); }
  const real = window.fetch.bind(window);
  const json = (body, status) => new Response(body === undefined ? null : JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, init) => {
    const req = new Request(input, init), u = new URL(req.url);
    if (u.host !== cfg.host) return real(input, init);
    const body = (req.method === 'GET' || req.method === 'HEAD') ? null : await req.clone().text();
    const single = (req.headers.get('accept') || '').includes('vnd.pgrst.object');
    window.__net.push({ method: req.method, path: u.pathname, query: u.search, body: body, prefer: req.headers.get('prefer'), accept: req.headers.get('accept'),
      apikey: !!req.headers.get('apikey'), bearer: (req.headers.get('authorization') || '').startsWith('Bearer '), client: req.headers.get('x-client-info') });
    const p = u.pathname;
    if (p === '/auth/v1/user') return json(cfg.session.user);
    if (p === '/auth/v1/token') return json(cfg.session);
    if (p === '/auth/v1/logout') { if (cfg.logoutUnreachable) throw new TypeError('Failed to fetch'); return new Response(null, { status: 204 }); }
    if (p === '/functions/v1/trello') return json({ boards: [{ id: 'b1', name: 'Shop board' }] });
    if (p.startsWith('/functions/v1/')) return json({ success: true });
    if (p === '/rest/v1/profiles') return json(single ? cfg.profile : [cfg.profile]);
    if (p === '/rest/v1/affiliate_materials') return json(cfg.materials);
    if (p === '/rest/v1/estimates') {
      if (req.method === 'GET') return json(single ? { estimate_data: cfg.saved } : cfg.rows);
      const row = Object.assign({ id: 'E1' }, JSON.parse(body || '{}'));
      return json(single ? row : [row], req.method === 'POST' ? 201 : 200);
    }
    if (p.startsWith('/rest/v1/')) return req.method === 'GET' ? json(single ? null : []) : json(undefined, 201);
    return json({}, 404);
  };
})();
"""

results, captured = [], {}


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + label + ("" if ok or not detail else " -- " + str(detail)[:220]))


def normal(r):
    """A request without what differs from run to run or between library versions (the version header)."""
    body = r["body"]
    try:
        body = json.loads(body)
        rows = body if isinstance(body, list) else [body]
        for row in rows:
            if isinstance(row, dict):
                for k in ("session_id", "p_session_id", "created_at", "updated_at", "trello_synced_at"):
                    row.pop(k, None)
    except (TypeError, ValueError):
        pass
    return json.dumps([r["method"], r["path"], sorted(urllib.parse.parse_qsl(r["query"].lstrip("?"))), body, r["prefer"], r["accept"], r["apikey"], r["bearer"]], sort_keys=True)


class Run:
    def __init__(self, base, signed_in=True, **extra):
        self.base = base
        cfg = dict(host=HOST, key=KEY, session=SESSION, signedIn=signed_in, profile=sip.PRO, materials=MATERIALS, rows=ROWS, saved=sip.saved(), **extra)
        self.br = sip.Browser(width=1280, height=900)
        self.thrown = []
        read = self.br.ws._msg

        def spy():
            m = read()
            if m.get("method") == "Runtime.exceptionThrown":
                d = m["params"]["exceptionDetails"]
                self.thrown.append(((d.get("exception") or {}).get("description") or d.get("text") or "")[:160])
            return m
        self.br.ws._msg = spy
        self.br.ws.call("Network.enable"); self.br.ws.call("Network.setBlockedURLs", {"urls": BLOCK + ["*ipapi.co*", "*cdn.botpress*"]})
        self.br.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": FAKE % json.dumps(cfg)})

    def go(self, path, settle=1.6):
        del self.thrown[:]
        self.br.ws.call("Page.navigate", {"url": self.base + path}); self.br.ws.wait_event("Page.loadEventFired"); time.sleep(settle)

    def ev(self, expr, wait=False):
        return self.br.ev(expr, wait)

    def net(self, scenario):
        rows = self.ev("window.__net") or []
        captured.setdefault(scenario, set()).update(normal(r) for r in rows)
        return rows

    def errors(self):
        self.ev("1")
        return self.thrown + (self.ev("window.__errs") or [])

    def close(self):
        self.br.close()


def hit(rows, method, path, query=""):
    return [r for r in rows if r["method"] == method and r["path"] == path and query in urllib.parse.unquote(r["query"])]


def scenario_sweep(base):
    run = Run(base)
    try:
        versions, bad = set(), {}
        for page in PAGES:
            run.go("/%s.html" % page)
            who = run.ev("(async () => { const r = await _sb.auth.getSession(); return r.data.session ? r.data.session.user.email : null; })()", True)
            rows = run.net("page " + page)
            versions.update(m for r in rows for m in re.findall(r"\d+\.\d+\.\d+", r["client"] or ""))
            errs = run.errors()
            if who != USER["email"] or not hit(rows, "GET", "/rest/v1/profiles") or errs:
                bad[page] = {"session": who, "profile reads": len(hit(rows, "GET", "/rest/v1/profiles")), "errors": errs[:2]}
        check("the library that runs is supabase-js %s" % VERSION, versions == {VERSION}, versions)
        check("%d pages: signed-in session found, profile read, no errors" % len(PAGES), PAGES and not bad, bad)
    finally:
        run.close()


def scenario_products_history_save_trello(base):
    run = Run(base)
    try:
        run.go("/mekpcalc.html")
        run.ev("(() => { const e = document.getElementById('resinVolume'); e.value = '1'; e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()")
        time.sleep(1.0)
        rows = run.net("related products")
        check("Related Products: the materials table is read and links are listed", hit(rows, "GET", "/rest/v1/affiliate_materials") and run.ev("document.querySelectorAll('#affiliateLinksList a').length") > 0, run.errors())

        run.go("/history.html")
        rows = run.net("history")
        check("History: the estimates are read and listed", hit(rows, "GET", "/rest/v1/estimates") and run.ev("document.body.innerText.includes('TE-20261007-1078')"), run.errors())

        run.go("/estimate.html?draft=E1", 2.5)
        check("Estimate: a saved draft loads", run.ev("document.getElementById('clientFirst').value === 'Ada' && document.querySelectorAll('.repair-card').length === 3"), run.errors())
        run.ev("window.__net.length = 0; document.getElementById('saveDraftBtn').click(); 1"); time.sleep(1.8)
        rows = run.net("save in place")
        check("Save updates that estimate in place (PATCH id=eq.E1, no insert)", len(hit(rows, "PATCH", "/rest/v1/estimates", "id=eq.E1")) == 1 and not hit(rows, "POST", "/rest/v1/estimates") and not run.errors(), [(r["method"], r["path"]) for r in rows])

        run.ev("window.__net.length = 0; 1")
        boards = run.ev("(async () => (await _trelloCall({ action: 'boards' })).boards.map(b => b.name).join())()", True)
        rows = run.net("trello")
        check("Trello: the function is called with the user's token and its answer is read", boards == "Shop board" and len(hit(rows, "POST", "/functions/v1/trello")) == 1 and rows[0]["bearer"], boards)
    finally:
        run.close()


def scenario_email(base):
    run = Run(base)
    try:
        run.go("/mekpcalc.html")
        run.ev("(() => { const e = document.getElementById('resinVolume'); e.value = '1'; e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()")
        time.sleep(1.0); run.ev("window.__net.length = 0; document.getElementById('btnEmailResults').click(); 1"); time.sleep(2.5)
        rows = run.net("email results")
        check("Email Me calls send-results", len(hit(rows, "POST", "/functions/v1/send-results")) == 1, run.errors() or [(r["method"], r["path"]) for r in rows])
        check("...and the calculation is logged and marked as emailed", hit(rows, "POST", "/rest/v1/calculator_events") and hit(rows, "POST", "/rest/v1/rpc/mark_email_captured"), [(r["method"], r["path"]) for r in rows])
    finally:
        run.close()


def scenario_sign_in_out(base):
    # two Log Out handlers: global-account-modal.js on the ordinary pages, auth.js on the estimator
    for name, page, extra in (("the server answers", "about", {}), ("the server cannot be reached", "about", {"logoutUnreachable": True}),
                              ("the server answers, on the estimator", "estimate", {}), ("the server cannot be reached, on the estimator", "estimate", {"logoutUnreachable": True})):
        run = Run(base, **extra)
        try:
            run.go("/%s.html" % page)
            run.ev("(async () => { await doLogout(); return 1; })()", True); time.sleep(0.8)
            rows = run.net("sign out, " + name)
            left = run.ev("localStorage.getItem(%s)" % json.dumps(KEY))
            check("Sign out when %s: this device is signed out" % name, hit(rows, "POST", "/auth/v1/logout") and left is None, {"token still stored": left is not None, "errors": run.errors()[:2]})
        finally:
            run.close()
    run = Run(base, signed_in=False)
    try:
        run.go("/about.html")
        who = run.ev("(async () => { const r = await _sb.auth.signInWithPassword({ email: 'tester@example.test', password: 'not-a-real-password' }); return r.error ? r.error.message : r.data.user.email; })()", True)
        time.sleep(1.0)
        rows = run.net("sign in")
        check("Sign in with a password: token request, then signed in", who == USER["email"] and hit(rows, "POST", "/auth/v1/token", "grant_type=password") and run.ev("localStorage.getItem(%s) !== null" % json.dumps(KEY)), who)
    finally:
        run.close()


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for f in (scenario_sweep, scenario_products_history_save_trello, scenario_email, scenario_sign_in_out):
            try:
                f(base)
            except Exception as e:
                check(f.__name__ + " ran", False, e)
    finally:
        srv.shutdown()
    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as fh:
            json.dump({k: sorted(v) for k, v in captured.items()}, fh, indent=1)
    print("%d of %d checks passed" % (sum(results), len(results)))
    sys.exit(0 if results and all(results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
