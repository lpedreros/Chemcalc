"""The real hosted Supabase library, with only the network faked.

    python tools/verify/supabase_library_check.py              checks (exit 1 on any failure)
    python tools/verify/supabase_library_check.py --json FILE  also write every request the site made, to compare two trees

Runs the pages in headless Chrome/Edge (extensions off) with the library the site ships. `fetch` is replaced before any
script runs: every request to the Supabase project is answered here and recorded; nothing is sent anywhere. Covers the
version that runs, sign-in state on every page that loads the library, Related Products, the History list, save in place,
the Trello call, Email Me with its analytics rows, sign in, and sign out with and without a reachable server. On the same
pages it reads the sign-in and account windows: every field has a name, every label points at one field, no id repeats.
At 390 and 1280 px it opens each of those windows, clicks each label and types into each field. It reads the name of every
box in the saved items of the Materials Library, and drives Upgrade to Pro: signed out, signed in from either window,
from other pages, two clicks, a failed answer and the Back button. No checkout page is opened.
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
LIBRARY = [{"id": "L1", "name": "Gelcoat quart", "unit": "each", "cost": 42.5, "markup": 40, "source": "custom", "url": None},
           {"id": "L2", "name": '3" roller', "unit": "each", "cost": 4, "markup": 40, "source": "affiliate", "url": "https://example.invalid/r"}]
ROWS = [{"id": "E1", "estimate_number": "TE-20261007-1078", "estimate_name": "", "customer_first": "Ada", "customer_last": "Lovelace", "boat_make": "Robalo", "boat_model": "R246",
         "grand_total": 3070, "created_at": "2026-10-07T12:00:00Z", "status": "draft", "trello_card_id": None}]

FAKE = r"""
(() => {
  const cfg = %s;
  if (window.top !== window) return;
  window.__net = []; window.__errs = []; window.__alerts = []; window.__shown = [];
  window.addEventListener('pageshow', e => window.__shown.push(e.persisted));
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
    if (p === '/functions/v1/create-checkout') {
      const sent = JSON.parse(localStorage.getItem('checkouts') || '[]'); sent.push(JSON.parse(body));
      localStorage.setItem('checkouts', JSON.stringify(sent));
      await new Promise(done => setTimeout(done, cfg.checkoutMs || 300));
      return cfg.checkoutFails ? json({ error: 'no' }, 500) : json({ url: cfg.checkoutUrl || '#checkout' });
    }
    if (p.startsWith('/functions/v1/')) return json({ success: true });
    if (p === '/rest/v1/custom_materials' && req.method === 'GET') return json(cfg.library);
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


# The two windows global-account-modal.js adds: their fields without a name, their labels that do not point at one field
# of the same window, and every id the page uses more than once.
ACCOUNT_AUDIT = r"""(() => {
  const text = e => (e.textContent || '').replace(/\s+/g, ' ').trim();
  const out = { fields: 0, unnamed: [], labels: [], twice: [] };
  for (const w of ['loginModal', 'accountModal'].map(id => document.getElementById(id)).filter(Boolean)) {
    for (const f of w.querySelectorAll('input:not([type="hidden"]), select, textarea')) {
      out.fields++;
      if (![...f.labels].some(text) && !(f.getAttribute('aria-label') || '').trim()) out.unnamed.push(f.id || f.dataset.field);
    }
    for (const l of w.querySelectorAll('label')) {
      const id = l.getAttribute('for');
      const at = id ? document.querySelectorAll('[id="' + id + '"]') : [];
      if (at.length !== 1 || !at[0].matches('input, select, textarea') || !w.contains(at[0])) out.labels.push(text(l) + ' -> ' + id);
    }
  }
  const seen = {};
  document.querySelectorAll('[id]').forEach(e => { seen[e.id] = (seen[e.id] || 0) + 1; });
  out.twice = Object.keys(seen).filter(k => seen[k] > 1);
  return out;
})()"""

# (window, how the page shows it, the panel that holds its fields, the fewest fields it shows)
SHOW_ACCOUNT = """(async () => { closeModal('loginModal'); await openAccountModal();
  switchAcctTab(document.querySelector('#accountModal [data-panel="%s"]')); return 1; })()"""
ACCOUNT_WINDOWS = (
    ("sign-in", "(() => { openModal('loginModal'); switchAuthTab('login'); return 1; })()", "authPanelLogin", 2),
    ("sign-up", "(() => { openModal('loginModal'); switchAuthTab('signup'); return 1; })()", "authPanelSignup", 3),
    ("profile", SHOW_ACCOUNT % "acctPanelProfile", "acctPanelProfile", 4),
    ("business info", SHOW_ACCOUNT % "acctPanelBizInfo", "acctPanelBizInfo", 9),
    ("Trello", SHOW_ACCOUNT % "acctPanelTrello", "acctPanelTrello", 3),
    ("materials library", SHOW_ACCOUNT % "acctPanelLibrary", "acctPanelLibrary", 6),
)
# Scrolls a field's label (or the field, when it has none) into view, empties the field and reports where to click.
AIM = """((id) => {
  const f = document.getElementById(id), label = f.labels[0], target = label || f;
  target.scrollIntoView({ block: 'center' });
  if (document.activeElement) document.activeElement.blur();
  const r = target.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
  const select = f.tagName === 'SELECT';
  const typed = select || f.readOnly ? null : ({ number: '12', email: 'a@example.test', url: 'https://example.invalid/x', tel: '555' }[f.type] || 'Abc');
  if (typed !== null) f.value = '';
  return { label: !!label, select: select, typed: typed, x: x, y: y, onTop: !!top && target.contains(top) };
})(%s)"""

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
        cfg = dict(host=HOST, key=KEY, session=SESSION, signedIn=signed_in, profile=sip.PRO, materials=MATERIALS, rows=ROWS, saved=sip.saved(), library=LIBRARY)
        cfg.update(extra)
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
        versions, bad, unnamed, labels, twice = set(), {}, {}, {}, {}
        for page in PAGES:
            run.go("/%s.html" % page)
            seen = run.ev(ACCOUNT_AUDIT)
            if seen["unnamed"] or seen["fields"] < (28 if page == "estimate" else 9):
                unnamed[page] = {"fields": seen["fields"], "unnamed": seen["unnamed"]}
            if seen["labels"]:
                labels[page] = seen["labels"]
            if seen["twice"]:
                twice[page] = seen["twice"]
            if page == "estimate":
                names = run.ev("[...document.querySelectorAll('#libTableBody input, #libTableBody select')].map(f => f.getAttribute('aria-label'))")
                wanted = ["%s, %s" % (column, item["name"]) for item in sorted(LIBRARY, key=lambda i: i["id"])
                          for column in ("Name", "Type", "Cost", "Markup %", "Buy URL")]
                check("estimate: every box of the saved library items is named with its column and the item", names == wanted, names)
            who = run.ev("(async () => { const r = await _sb.auth.getSession(); return r.data.session ? r.data.session.user.email : null; })()", True)
            rows = run.net("page " + page)
            versions.update(m for r in rows for m in re.findall(r"\d+\.\d+\.\d+", r["client"] or ""))
            errs = run.errors()
            if who != USER["email"] or not hit(rows, "GET", "/rest/v1/profiles") or errs:
                bad[page] = {"session": who, "profile reads": len(hit(rows, "GET", "/rest/v1/profiles")), "errors": errs[:2]}
        check("the library that runs is supabase-js %s" % VERSION, versions == {VERSION}, versions)
        check("%d pages: signed-in session found, profile read, no errors" % len(PAGES), PAGES and not bad, bad)
        check("%d pages: every field in the sign-in and account windows has a name" % len(PAGES), PAGES and not unnamed, unnamed)
        check("%d pages: every label in those windows points at one existing field" % len(PAGES), PAGES and not labels, labels)
        check("%d pages: no id is used twice" % len(PAGES), PAGES and not twice, twice)
    finally:
        run.close()


def scenario_account_windows(base):
    for width in (390, 1280):
        run = Run(base)
        try:
            run.br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": False})
            run.go("/estimate.html", 2.5)
            for window, show, panel, least in ACCOUNT_WINDOWS:
                run.ev(show, True); time.sleep(0.8)
                if panel == "acctPanelTrello":   # the board and list row shows only when Trello is connected
                    run.ev("['trelloConnectRow', 'trelloBoardRow'].forEach(id => { document.getElementById(id).style.display = ''; })")
                ids = run.ev("[...document.querySelectorAll('#%s input[id], #%s select[id], #%s textarea[id]')].filter(f => f.getClientRects().length).map(f => f.id)" % (panel, panel, panel))
                shown = run.ev("[...document.querySelectorAll('#%s label')].filter(l => l.getClientRects().length).length" % panel)
                bad, tied = {}, 0
                for field in ids:
                    aim = run.ev(AIM % json.dumps(field))
                    tied += aim["label"]
                    if aim["select"] and not aim["label"]:
                        continue   # a click would open its list
                    for kind in ("mousePressed", "mouseReleased"):
                        run.br.ws.call("Input.dispatchMouseEvent", {"type": kind, "x": aim["x"], "y": aim["y"], "button": "left", "clickCount": 1})
                    if aim["typed"] is not None:
                        run.br.ws.call("Input.insertText", {"text": aim["typed"]})
                    got = run.ev("(() => ({ focus: document.activeElement.id, value: document.getElementById(%s).value }))()" % json.dumps(field))
                    if not aim["onTop"] or got["focus"] != field or (aim["typed"] is not None and got["value"] != aim["typed"]):
                        bad[field] = dict(got, onTop=aim["onTop"], label=aim["label"])
                check("%d px: the %s window opens, each label or field takes the cursor and holds what is typed" % (width, window),
                      len(ids) >= least and tied == shown and not bad and not run.errors(),
                      {"fields": len(ids), "labels shown": shown, "tied": tied, "bad": bad, "errors": run.errors()[:2]})
        finally:
            run.close()


MONTHLY, ANNUAL = "price_1U1b72FiIkcVqHXIn9kpkCPQ", "price_1U1b8jFiIkcVqHXINIsKENRB"
WELCOME = "https://chemcalc.co/estimate.html?upgrade=success"
LINE = "Sign in or create a free account first. Then you can upgrade to Pro."
TOOLBAR, BUY, ACCT_BUY = ".btn-tier-upgrade", "#upgradeModal .btn-plan-pro", "#subUpgradeBlock .btn-modal-primary"
MONTH_UP, YEAR_UP = ("#upgradeModal .plan-toggle-row button:nth-of-type(%d)" % n for n in (1, 2))
MONTH_ACCT, YEAR_ACCT = ("#subUpgradeBlock .plan-toggle-row button:nth-of-type(%d)" % n for n in (1, 2))
LOG_IN, GOOGLE, CLOSE = "#authPanelLogin .btn-modal-primary", "#authPanelLogin .btn-google", "#loginModal .modal-close"
# The open windows, the sign-in window's upgrade line, the plan each window highlights, both upgrade buttons, what was sent.
UPGRADE_STATE = r"""(() => {
  const shown = e => !!e && e.getClientRects().length > 0;
  const plan = s => { const b = document.querySelector(s); return !b ? null : /annual/i.test(b.textContent) ? 'annual' : 'monthly'; };
  const note = document.getElementById('loginUpgradeNote');
  const buy = [...document.querySelectorAll('#upgradeModal .btn-plan-pro, #subUpgradeBlock .btn-modal-primary')];
  return { windows: ['upgradeModal', 'accountModal', 'loginModal'].filter(id => shown(document.getElementById(id))).map(id => id.replace('Modal', '')),
    line: shown(note) ? note.textContent : null,
    upgrade: plan('#upgradeModal .plan-toggle-btn.active'), account: plan('#accountModal .btn-plan-toggle.active'),
    price: (document.getElementById('selectedPlanPrice') || {}).textContent || null,
    buttons: buy.map(b => [b.textContent.trim(), b.disabled]), alerts: window.__alerts.slice(),
    sent: JSON.parse(localStorage.getItem('checkouts') || '[]') };
})()"""
cases = []


class Kept(sip.Site):
    """Serves the same files without no-store, which lets the browser keep a page in memory."""
    def end_headers(self):
        http.server.SimpleHTTPRequestHandler.end_headers(self)


def click(run, selector, times=1):
    at = run.ev("""(() => { const e = document.querySelector(%s); if (!e || !e.getClientRects().length) return null;
        e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        return e.contains(document.elementFromPoint(x, y)) ? [x, y] : null; })()""" % json.dumps(selector))
    if not at:
        return False
    for _ in range(times):
        for kind in ("mousePressed", "mouseReleased"):
            run.br.ws.call("Input.dispatchMouseEvent", {"type": kind, "x": at[0], "y": at[1], "button": "left", "clickCount": 1})
    time.sleep(0.25)
    return True


def state(run, settle=0.0):
    time.sleep(settle)
    return run.ev(UPGRADE_STATE)


def sign_in(run):
    """Signs in by password in the sign-in window, opening it from the page first when it is shut."""
    run.ev("""(() => { if (!document.getElementById('loginModal').getClientRects().length) openModal('loginModal'); switchAuthTab('login');
        document.getElementById('loginEmail').value = 'tester@example.test'; document.getElementById('loginPassword').value = 'not-a-real-password'; return 1; })()""")
    click(run, LOG_IN)
    return state(run, 1.8)


def open_subscription(run):
    run.ev("(async () => { await openAccountModal(); return 1; })()", True)
    click(run, '#accountModal [data-panel="acctPanelSubscription"]')


def case(name, run, ok, seen):
    sent = seen["sent"]
    cases.append({"case": name, "windows": seen["windows"], "upgrade": seen["upgrade"], "account": seen["account"], "requests": len(sent),
                  "sent": [{k: r.get(k) for k in ("priceId", "successUrl", "cancelUrl")} for r in sent]})
    errs = run.errors()
    check("upgrade, " + name, ok and not errs, dict(seen, errors=errs[:2]) if errs else seen)


def asked(seen, price, cancel, count=1):
    return len(seen["sent"]) == count and all(r["priceId"] == price and r["successUrl"] == WELCOME and r["cancelUrl"] == cancel for r in seen["sent"])


def scenario_upgrade(base):
    kept_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Kept); kept = "http://127.0.0.1:%d" % kept_server.server_address[1]
    threading.Thread(target=kept_server.serve_forever, daemon=True).start()
    here = base + "/estimate.html"
    held = [["Redirecting to checkout\u2026", True], ["Upgrade to Pro", True]]
    free = [["Upgrade to Pro", False], ["Upgrade to Pro", False]]

    def steps(name, body, **cfg):
        cfg.setdefault("profile", sip.FREE)
        run = Run(cfg.pop("base", base), **cfg)
        try:
            body(run)
        except Exception as e:
            check("upgrade, %s ran" % name, False, e)
        finally:
            run.close()

    def signed_out(plan):
        def body(run):
            run.go("/estimate.html")
            click(run, TOOLBAR)
            if plan == "annual":
                click(run, YEAR_UP)
            click(run, BUY)
            s = state(run, 0.6)
            case("signed out, %s: Upgrade to Pro opens sign-in with the line" % plan, run, s["windows"] == ["login"] and s["line"] == LINE and not s["sent"], s)
            s = sign_in(run)
            case("signed out, %s: after a password sign-in the upgrade window is back with that plan" % plan, run,
                 s["windows"] == ["upgrade"] and s["upgrade"] == s["account"] == plan and not s["sent"], s)
            click(run, BUY)
            s = state(run, 1.0)
            case("signed out, %s: then one click asks for that plan" % plan, run, asked(s, ANNUAL if plan == "annual" else MONTHLY, here), s)
            run.go("/estimate.html")
            s = state(run)
            case("signed out, %s: the upgrade window comes back only once" % plan, run, s["windows"] == [], s)
        return body

    def google(cancelled):
        def body(run):
            run.go("/estimate.html")
            click(run, TOOLBAR); click(run, YEAR_UP); click(run, BUY)
            run.ev("_sb.auth.signInWithOAuth = async o => { window.__oauth = o.options; return { data: {}, error: null }; }; 1")
            click(run, GOOGLE)
            back = run.ev("window.__oauth ? window.__oauth.redirectTo : null") or here
            if not cancelled:
                run.ev("localStorage.setItem(%s, %s); 1" % (json.dumps(KEY), json.dumps(json.dumps(SESSION))))
            run.go(back[len(base):], 2.5)
            s = state(run)
            if cancelled:
                case("Google, left without signing in: nothing opens", run, s["windows"] == [] and not s["sent"], s)
                s = sign_in(run)
                case("Google, left without signing in: a later sign-in opens no upgrade window", run, s["windows"] == [], s)
                return
            case("signed out, Google: back with the upgrade window and the annual plan", run, s["windows"] == ["upgrade"] and s["upgrade"] == s["account"] == "annual", s)
            click(run, BUY)
            s = state(run, 1.0)
            case("signed out, Google: then one click asks for the annual plan", run, asked(s, ANNUAL, here), s)
        return body

    def closing(run):
        run.go("/estimate.html")
        click(run, TOOLBAR); click(run, BUY)
        click(run, CLOSE)
        run.ev("openModal('loginModal'); 1")
        s = state(run, 0.4)
        case("closed with the X: the line is gone when the window is opened another way", run, s["windows"] == ["login"] and s["line"] is None, s)
        click(run, CLOSE)
        click(run, TOOLBAR); click(run, BUY)
        again = state(run, 0.4)
        for kind in ("mousePressed", "mouseReleased"):
            run.br.ws.call("Input.dispatchMouseEvent", {"type": kind, "x": 6, "y": 450, "button": "left", "clickCount": 1})
        s = sign_in(run)
        case("closed by clicking outside: a later sign-in opens no upgrade window", run, again["line"] == LINE and s["windows"] == [] and not s["sent"], s)

    def pro(run):
        run.go("/estimate.html")
        click(run, TOOLBAR); click(run, BUY)
        opened = state(run, 0.4)
        s = sign_in(run)
        case("signed out, a Pro account: sign-in shows no upgrade window", run, opened["windows"] == ["login"] and s["windows"] == [] and not s["sent"], s)

    def from_upgrade_window(run):
        run.go("/estimate.html")
        click(run, TOOLBAR); click(run, YEAR_UP)
        s = state(run)
        case("signed in, Annual in the upgrade window: both windows and the price show it", run,
             s["upgrade"] == s["account"] == "annual" and s["price"] == "$39/year", s)
        click(run, BUY)
        click(run, MONTH_UP)
        s = state(run)
        case("signed in, upgrade window: its button shows the redirect, both buttons are held, the plan stays", run,
             s["buttons"] == held and s["upgrade"] == s["account"] == "annual", s)
        s = state(run, 1.8)
        case("signed in, upgrade window: one click, the annual plan", run, asked(s, ANNUAL, here), s)

    def from_account_window(run):
        run.go("/estimate.html")
        open_subscription(run); click(run, YEAR_ACCT); click(run, MONTH_ACCT); click(run, YEAR_ACCT)
        s = state(run)
        case("signed in, Annual in the account window: both windows and the price show it", run,
             s["upgrade"] == s["account"] == "annual" and s["price"] == "$39/year", s)
        click(run, ACCT_BUY)
        s = state(run)
        case("signed in, account window: its button shows the redirect and both buttons are held", run, s["buttons"] == held[::-1], s)
        s = state(run, 1.8)
        case("signed in, account window: one click, the annual plan", run, asked(s, ANNUAL, here), s)

    def two_clicks(run):
        run.go("/estimate.html")
        open_subscription(run)
        click(run, ACCT_BUY, times=2)
        run.ev("closeModal('accountModal'); openModal('upgradeModal'); 1")
        click(run, BUY, times=2)
        s = state(run, 2.2)
        case("signed in, quick clicks on both buttons: one checkout", run, asked(s, MONTHLY, here), s)

    def failing(run):
        run.go("/estimate.html")
        open_subscription(run); click(run, ACCT_BUY)
        s = state(run, 1.2)
        case("an error answer: one alert, both buttons work again with their own text", run, len(s["alerts"]) == 1 and s["buttons"] == free and len(s["sent"]) == 1, s)
        click(run, ACCT_BUY)
        s = state(run, 1.2)
        case("an error answer: a second try sends again", run, len(s["sent"]) == 2 and len(s["alerts"]) == 2, s)

    def back_button(run):
        run.go("/estimate.html")
        open_subscription(run); click(run, ACCT_BUY)
        time.sleep(2.0)
        away = run.ev("location.href")
        run.ev("history.back(); 1"); time.sleep(2.5)
        from_memory = run.ev("window.__shown.indexOf(true) !== -1")
        s = state(run)
        case("Back from the checkout page, page kept in memory: both buttons work again", run,
             "fake-checkout" in away and from_memory and s["buttons"] == free and len(s["sent"]) == 1, s)
        click(run, ACCT_BUY)
        time.sleep(2.0)
        run.ev("history.back(); 1"); time.sleep(2.5)
        s = state(run)
        case("Back from the checkout page: a second checkout can be started", run,
             asked(s, MONTHLY, kept + "/estimate.html", count=2) and s["buttons"] == free, s)

    def elsewhere(path, plan):
        def body(run):
            run.go(path, 2.0)
            open_subscription(run)
            if plan == "annual":
                click(run, YEAR_ACCT)
            click(run, ACCT_BUY)
            s = state(run, 1.2)
            case("signed in on %s: one click, the %s plan, back to that address" % (path, plan), run,
                 s["account"] == plan and asked(s, ANNUAL if plan == "annual" else MONTHLY, base + path), s)
        return body

    def session_gone(run):
        run.go("/services.html", 2.0)
        open_subscription(run)
        run.ev("(async () => { await _sb.auth.signOut({ scope: 'local' }); return 1; })()", True); time.sleep(0.6)
        click(run, ACCT_BUY)
        s = state(run, 0.4)
        case("session ended while the account window is open: sign-in with the line", run, s["windows"] == ["login"] and s["line"] == LINE and not s["sent"], s)
        s = sign_in(run)
        case("...and after signing in the account window is back on Subscription", run,
             s["windows"] == ["account"] and run.ev("document.getElementById('subUpgradeBlock').getClientRects().length > 0"), s)

    def welcome(run):
        run.go("/estimate.html?upgrade=success", 4.0)
        s = state(run)
        case("a paid return: the welcome shows and the address is cleared", run,
             any("Welcome to ChemCalc Pro" in a for a in s["alerts"]) and run.ev("location.search") == "" and not s["sent"], s)

    try:
        steps("signed out, monthly", signed_out("monthly"), signed_in=False)
        steps("signed out, annual", signed_out("annual"), signed_in=False)
        steps("signed out, Google", google(False), signed_in=False)
        steps("Google cancelled", google(True), signed_in=False)
        steps("closing", closing, signed_in=False)
        steps("signed out, Pro", pro, signed_in=False, profile=sip.PRO)
        steps("upgrade window", from_upgrade_window, checkoutMs=1500)
        steps("account window", from_account_window, checkoutMs=1500)
        steps("two clicks", two_clicks, checkoutMs=1500)
        steps("error answer", failing, checkoutFails=True)
        # the stand-in checkout page is served from another origin than the estimator
        steps("Back button", back_button, base=kept, checkoutUrl=base + "/privacy.html?fake-checkout")
        steps("services", elsewhere("/services.html", "annual"))
        steps("contact", elsewhere("/contact.html?subject=x", "monthly"))
        steps("session ended", session_gone)
        steps("welcome", welcome)
    finally:
        kept_server.shutdown()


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
        for f in (scenario_sweep, scenario_account_windows, scenario_upgrade, scenario_products_history_save_trello, scenario_email, scenario_sign_in_out):
            try:
                f(base)
            except Exception as e:
                check(f.__name__ + " ran", False, e)
    finally:
        srv.shutdown()
    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as fh:
            json.dump(dict({k: sorted(v) for k, v in captured.items()}, **{"upgrade cases": cases}), fh, indent=1)
    print("%d of %d checks passed" % (sum(results), len(results)))
    sys.exit(0 if results and all(results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
