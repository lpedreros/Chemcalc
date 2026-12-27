"""What supabase_library_check and upgrade_check share: the site's pages with the library they ship, a `fetch` that
answers every request to the Supabase project and records it (nothing is sent anywhere), and the ways to drive a page.

One browser serves a whole check. Each Run has a browser context of its own: its own storage, cache and history.
A wait is for the thing expected: the page ready, the project's answers read, an element shown, a state on screen.
"""
import sys
sys.dont_write_bytecode = True
import base64, json, time, urllib.parse, urllib.request

import save_in_place_check as sip
from batch_1212_check import BLOCK, B8_DATA

HOST = "rnrzjlfpwxzomupnxikt.supabase.co"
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

# __authed counts the sign-in states the page has announced, __tiered is set once setUserTier has run, and __busy counts
# the requests still being answered.
FAKE = r"""
(() => {
  const cfg = %s;
  if (window.top !== window) return;
  window.__net = []; window.__errs = []; window.__alerts = []; window.__shown = []; window.__authed = 0; window.__busy = 0;
  window.addEventListener('pageshow', e => window.__shown.push(e.persisted));
  window.addEventListener('chemcalc:authchange', () => { window.__authed++; });
  document.addEventListener('DOMContentLoaded', () => {
    const tier = window.setUserTier;
    if (tier) window.setUserTier = function () { const out = tier.apply(this, arguments); window.__tiered = true; return out; };
  });
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
  window.__confirms = [];
  // A jump to the billing page is recorded, with the number of messages shown before it, and cancelled.
  window.__left = [];
  if (window.navigation) window.navigation.addEventListener('navigate', e => {
    if (new URL(e.destination.url).host !== 'billing.stripe.com') return;
    e.preventDefault(); window.__left.push([e.destination.url, window.__alerts.length]);
  });
  window.alert = m => window.__alerts.push(String(m)); window.confirm = m => { window.__confirms.push(String(m)); return true; }; window.print = () => {};
  const lib = (cfg.library || []).slice(); let made = 0;
  if (cfg.signedIn && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem(cfg.key, JSON.stringify(cfg.session)); }
  const real = window.fetch.bind(window);
  const json = (body, status) => new Response(body === undefined ? null : JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  const answer = async (req, u) => {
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
      if (cfg.checkoutAnswer) return json(cfg.checkoutAnswer[1], cfg.checkoutAnswer[0]);
      return cfg.checkoutFails ? json({ error: 'no' }, 500) : json({ url: cfg.checkoutUrl || '#checkout' });
    }
    if (p.startsWith('/functions/v1/')) return json({ success: true });
    if (p === '/auth/v1/signup') {
      const sent = JSON.parse(localStorage.getItem('signups') || '[]'), asked = JSON.parse(body);
      sent.push({ redirect: u.searchParams.get('redirect_to'), name: (asked.data || {}).full_name });
      localStorage.setItem('signups', JSON.stringify(sent));
      return json({ id: 'new-user', aud: 'authenticated', email: asked.email, confirmation_sent_at: '2026-01-01T00:00:00Z' });
    }
    if (p === '/rest/v1/custom_materials') {
      const id = (u.searchParams.get('id') || '').replace(/^eq\./, ''), at = lib.findIndex(i => i.id === id);
      if (req.method === 'GET') return json(lib);
      if (req.method === 'DELETE') { if (at > -1) lib.splice(at, 1); return new Response(null, { status: 204 }); }
      const row = Object.assign(req.method === 'POST' ? { id: 'N' + (++made) } : Object.assign({}, lib[at]), JSON.parse(body));
      if (req.method === 'POST') lib.push(row); else lib[at] = row;
      return json(single ? row : [row], req.method === 'POST' ? 201 : 200);
    }
    if (p === '/rest/v1/profiles') {
      if (window.__hang) await new Promise(() => {});   // a case sets __hang for a read that never answers
      if (cfg.profileMs) await new Promise(done => setTimeout(done, cfg.profileMs));
      if (cfg.profileFails) return json({ code: 'XX000', message: 'the profile cannot be read' }, 400);
      // a case sets __failLoads for loads of the profile that fail while reads of the plan alone still answer
      if (window.__failLoads && u.searchParams.get('select') !== 'tier,subscription_status') return json({ code: 'XX000', message: 'the load fails' }, 400);
      const profile = window.__profile || cfg.profile;   // a case sets __profile to change the account after the page has loaded
      // a case queues answers in __late, one for each next read: the account as it is when asked, given after ms (null:
      // never). `then` is the account from that moment on, and __lateDone counts the late answers given.
      const late = (window.__late || []).shift();
      if (late) {
        if (late.then) window.__profile = late.then;
        if (late.ms === null) await new Promise(() => {});
        await new Promise(done => setTimeout(done, late.ms));
        window.__lateDone = (window.__lateDone || 0) + 1;
      }
      return json(single ? profile : [profile]);
    }
    if (p === '/rest/v1/affiliate_materials') return json(cfg.materials);
    if (p === '/rest/v1/estimates') {
      if (req.method === 'GET') return json(single ? { estimate_data: cfg.saved } : cfg.rows);
      const row = Object.assign({ id: 'E1' }, JSON.parse(body || '{}'));
      return json(single ? row : [row], req.method === 'POST' ? 201 : 200);
    }
    if (p.startsWith('/rest/v1/')) return req.method === 'GET' ? json(single ? null : []) : json(undefined, 201);
    return json({}, 404);
  };
  window.fetch = async (input, init) => {
    const req = new Request(input, init), u = new URL(req.url);
    if (u.host !== cfg.host) return real(input, init);
    window.__busy++;
    const stopped = new Promise((_, fail) => req.signal.addEventListener('abort', () => fail(req.signal.reason)));
    try { return await Promise.race([answer(req, u), stopped]); } finally { window.__busy--; }
  };
})();
"""

# The page has loaded, its windows are there and its sign-in state is known (on a page with auth.js, after setUserTier too).
READY = ("document.readyState === 'complete' && window.__authed > 0 && !!document.getElementById('loginModal') && !!document.getElementById('accountModal')"
         " && (typeof authInit !== 'function' || window.__tiered === true)")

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


class Page(sip.Browser):
    """A page in a browser context of its own, in the one browser the check runs."""
    host = root = None   # the browser, and its socket for browser-wide commands

    def __init__(self, width=1280, height=900):
        if Page.host is None:
            Page.host = sip.Browser(width=width, height=height)
            version = json.load(urllib.request.urlopen("http://127.0.0.1:%d/json/version" % Page.host.port, timeout=10))
            Page.root = sip.WS(version["webSocketDebuggerUrl"])
        self.context = Page.root.call("Target.createBrowserContext")["browserContextId"]
        target = Page.root.call("Target.createTarget", {"url": "about:blank", "browserContextId": self.context, "newWindow": True})["targetId"]
        self.ws = sip.WS("ws://127.0.0.1:%d/devtools/page/%s" % (Page.host.port, target))
        for m in ("Page.enable", "Runtime.enable"): self.ws.call(m)
        self.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": False})
        self.ws.call("Emulation.setFocusEmulationEnabled", {"enabled": True})
        self.ws.call("Page.bringToFront")

    def close(self):
        self.ws.s.close()
        Page.root.call("Target.disposeBrowserContext", {"browserContextId": self.context})


def close_browser():
    if Page.host is not None:
        Page.root.s.close()
        Page.host.close()
        Page.host = Page.root = None


class Run:
    def __init__(self, base, signed_in=True, **extra):
        self.base = base
        cfg = dict(host=HOST, key=KEY, session=SESSION, signedIn=signed_in, profile=sip.PRO, materials=MATERIALS, rows=ROWS, saved=sip.saved(), library=LIBRARY)
        cfg.update(extra)
        self.br = Page()
        self.thrown = []
        read = self.br.ws._msg

        def spy():
            m = read()
            if m.get("method") == "Runtime.exceptionThrown":
                d = m["params"]["exceptionDetails"]
                self.thrown.append(((d.get("exception") or {}).get("description") or d.get("text") or "")[:160])
            return m
        self.br.ws._msg = spy
        self.br.ws.call("Network.enable"); self.br.ws.call("Network.setBlockedURLs", {"urls": BLOCK + ["*ipapi.co*", "*cdn.botpress*", "*stripe.com*"]})
        self.br.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": FAKE % json.dumps(cfg)})

    def go(self, path, ready=READY, quiet=0.0):
        """Opens the address, waits until the page is ready, then stays quiet for that many seconds."""
        del self.thrown[:]
        self.br.ws.call("Page.navigate", {"url": self.base + path}); self.br.ws.wait_event("Page.loadEventFired")
        self.until(ready)
        time.sleep(quiet)

    def ev(self, expr, wait=False):
        return self.br.ev(expr, wait)

    def until(self, expr, timeout=8.0):
        """The value of the JavaScript expression once it is truthy, or its last value when time is up."""
        end = time.time() + timeout
        while True:
            try:
                got = self.ev(expr)
            except RuntimeError:     # the page is between two addresses
                got = None
            if got or time.time() >= end:
                return got
            time.sleep(0.04)

    def settled(self, timeout=8.0):
        """Waits until no request to the project is being answered, three looks in a row."""
        end, still = time.time() + timeout, 0
        while still < 3 and time.time() < end:
            still = still + 1 if self.ev("window.__busy === 0") else 0
            time.sleep(0.04)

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


# Where to click the element: its middle, when it is shown and nothing covers it.
AIM_AT = """((s) => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null;
  e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  return e.contains(document.elementFromPoint(x, y)) ? [x, y] : null; })(%s)"""


def click(run, selector, times=1, timeout=5.0):
    """Clicks the element once it is shown, uncovered and in the same place two looks in a row; False when that does not happen."""
    end, last = time.time() + timeout, None
    while True:
        at = run.ev(AIM_AT % json.dumps(selector))
        if at and at == last:
            break
        if time.time() >= end:
            return False
        last = at
        time.sleep(0.04)
    for _ in range(times):
        for kind in ("mousePressed", "mouseReleased"):
            run.br.ws.call("Input.dispatchMouseEvent", {"type": kind, "x": at[0], "y": at[1], "button": "left", "clickCount": 1})
    return True
