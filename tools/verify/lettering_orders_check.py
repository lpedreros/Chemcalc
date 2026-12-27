"""The shop owner's page (testing/lettering-orders.html): who sees it, the jobs, their money and the vinyl, every button, and its layout.

    python tools/verify/lettering_orders_check.py [--shots FOLDER]

A stand-in inside the page takes the place of the whole database client: sign-in, tables, the stock rule and both
functions. Nothing leaves this computer. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import base64, http.server, json, threading, time
from pathlib import Path

from common import SITE
import save_in_place_check as sip

sip.PORT = 9384
BLOCK = ["*supabase.co*", "*formspree.io*", "*google-analytics*", "*analytics.google*", "*googletagmanager*", "*doubleclick*",
         "*googlesyndication*", "*facebook*", "*paypal*", "*trello.com*", "*chemcalc.co*"]
LISTS = ["Need To Estimate", "Estimate Approved", "In Progress", "Work Completed", "Billed", "Paid by Client", "Cancelled", "Archived"]
results = []


def order(number, name, **more):
    """One saved order, as the table holds it."""
    design = {"v": 1, "t": "boat", "x": "Second Wind", "f": "Anton", "q": 1}
    piece = {"design": design, "price": "$185", "ship": "$12", "size": "60 x 9 in", "capitals": "8 in",
             "words": {"type": "Boat name", "text": "Second Wind\nPort Jefferson, NY", "colors": "Letters Black; Outline 1 Gold",
                       "material": "Cut vinyl: letters Black on 651 film (651-070), outline 1 Gold on 651 film", "font": "Anton",
                       "file": "Second Wind cut.pdf", "note": ""}}
    row = {"id": "00000000-0000-4000-8000-%012d" % number, "number": number, "created_at": "2026-12-%02dT15:00:00Z" % (number % 28 + 1),
           "kind": "order", "name": name, "email": "pat%d@example.test" % number, "phone": "(631) 555-0100", "zip": "11777",
           "message": "", "fulfill": "ship", "skip_measure": False, "pieces": [piece], "totals": {"total": "$197"},
           "thanks": {"state": "sent"}, "shop": {"state": "sent"}, "files": [{"piece": 1}],
           "vinyl": [{"film": 651, "color": "Black", "feet": 5.3, "left": 24.7, "reorder": 6}],
           "vinyl_taken_at": "2026-12-20T15:00:00Z", "vinyl_returned_at": None, "card_id": "card%d" % number,
           "card_url": "https://trello.com/c/card%d" % number, "card_list": "L1", "card_state": "ok", "card_done": True,
           "card_error": None, "accepted_at": None, "cancelled_at": None, "done_at": "2026-12-20T15:00:10Z"}
    row.update(more)
    return row


def shop():
    long_text = "Supercalifragilisticexpialidocious Adventures of the North Shore"
    rows = [
        order(1012, "Pat Sample"),
        order(1011, "Casey Price", kind="request", fulfill="install", card_list="L0", vinyl_taken_at=None, totals={"total": ""},
              message="Where on the boat?\nThe transom."),
        order(1010, "Robin Trouble", card_id=None, card_url=None, card_list=None, card_done=False, card_error="the board did not answer",
              thanks={"state": "failed"}, shop={"state": "failed"}, files=[{"piece": 1, "error": "no file within 60 seconds"}]),
        order(1009, "Drew Deleted", card_state="missing"),
        order(1008, "Sam Closed", card_state="closed"),
        order(1007, long_text, email="a-very-long-address-that-goes-on-and-on@example-domain.test", card_list="L1"),
        order(1006, "Alex Older", card_list="L7"),
        order(1005, "Jo Gone", card_list="L6", cancelled_at="2026-12-21T15:00:00Z", vinyl_returned_at="2026-12-21T15:00:00Z"),
    ]
    colors = [{"film": 651, "color": "Black", "roll_width": 30, "feet_left": 24.7, "reorder_point": 6},
              {"film": 651, "color": "Gold", "roll_width": 30, "feet_left": 4.2, "reorder_point": 6},
              {"film": 220, "color": "White", "roll_width": 30, "feet_left": -3, "reorder_point": 6}]
    changes = [{"id": 2, "created_at": "2026-12-20T15:00:00Z", "film": 651, "color": "Black", "kind": "order", "feet": -5.3,
                "left_after": 24.7, "order_number": 1012},
               {"id": 1, "created_at": "2026-12-19T15:00:00Z", "film": 651, "color": "Black", "kind": "roll", "feet": 30,
                "left_after": 30, "order_number": None}]
    return {"lettering_orders": rows, "lettering_colors": colors, "lettering_stock_changes": changes}


# The stand-in client. Who is signed in comes from the store, so a reload keeps it.
HOOK = r"""
window.__errs = [];
addEventListener('error', e => __errs.push(String(e.message || (e.target && (e.target.src || e.target.href)) || e.type)), true);
addEventListener('unhandledrejection', e => __errs.push('rejection: ' + e.reason));
(() => { const was = console.error; console.error = (...a) => { __errs.push('console.error: ' + a.join(' ')); was.apply(console, a); }; })();
window.__calls = []; window.__reads = []; window.__downloads = [];
// What a check asks to have in place from the first read on: tables, what Stripe has refunded, how long it takes, replies.
const preset = JSON.parse(localStorage.getItem('__preset') || '{}');
window.__db = preset.db || %(db)s;
window.__board = %(board)s;
window.__reply = preset.reply || {};
window.__refunds = preset.refunds || {};
window.__slow = preset.slow || 0;
window.__who = () => JSON.parse(localStorage.getItem('__who') || 'null');
window.__session = () => { const u = __who(); return u ? {access_token: 'stand-in', user: u} : null; };
const listeners = [];
window.__signIn = user => { if (user) localStorage.setItem('__who', JSON.stringify(user)); else localStorage.removeItem('__who');
  listeners.forEach(f => f(user ? 'SIGNED_IN' : 'SIGNED_OUT', __session())); };
function answer(value) { return Promise.resolve(value); }
function table(name) {
  const filters = [];
  let remove = false, one = false, limit = null, kinds = false;
  const q = {
    select() { return q; }, order() { return q; }, limit(n) { limit = n; return q; },
    eq(column, value) { filters.push(r => String(r[column]) === String(value)); return q; }, single() { one = true; return q; },
    in(column, values) { filters.push(r => values.includes(r[column])); kinds = column === 'kind'; return q; },
    delete() { remove = true; return q; }, update() { return q; }, insert() { return q; }, upsert() { return q; },
    then(done, failed) {
      __reads.push([name, remove ? 'delete' : 'select']);
      let out;
      if (__reply.tables === 'fail' || (kinds && __reply.entered === 'fail')) out = {data: null, error: {message: 'stand-in: the database is away'}};
      else if (name === 'profiles') out = {data: {full_name: 'Stand In', tier: 'free'}, error: null};
      else {
        // the database's own rule: only the owner is given anything
        const mine = __who() && __who().app_metadata && __who().app_metadata.role === 'owner';
        let rows = mine ? (__db[name] || []) : [];
        filters.forEach(f => { rows = rows.filter(f); });
        if (remove) __db[name] = __db[name].filter(r => !rows.includes(r));
        if (limit) rows = rows.slice(0, limit);
        out = {data: JSON.parse(JSON.stringify(one ? rows[0] || null : rows)), error: null};
      }
      return answer(out).then(done, failed);
    }
  };
  return q;
}
function refusal(text) { return {data: null, error: {context: {json: () => answer({error: text})}}}; }
const client = {
  auth: {
    getSession: () => answer({data: {session: __session()}}), getUser: () => answer({data: {user: __who()}}),
    onAuthStateChange: f => { listeners.push(f); return {data: {subscription: {unsubscribe() {}}}}; },
    signOut: () => { __signIn(null); return answer({error: null}); }
  },
  from: table,
  rpc: (name, args) => {
    __calls.push(['rpc ' + name, args]);
    if (__reply.rpc) return answer({data: null, error: {message: __reply.rpc}});
    let row = __db.lettering_colors.find(c => c.film === args.p_film && c.color === args.p_color);
    if (!row) { row = {film: args.p_film, color: args.p_color, roll_width: args.p_roll_width || 30, feet_left: 0, reorder_point: 6}; __db.lettering_colors.push(row); }
    row.feet_left = args.p_kind === 'measured' ? args.p_feet : row.feet_left + (args.p_kind === 'roll' ? args.p_feet : -args.p_feet);
    __db.lettering_stock_changes.unshift({id: 100 + __calls.length, created_at: '2026-12-28T19:00:00Z', film: args.p_film, color: args.p_color, kind: args.p_kind,
      feet: args.p_feet, left_after: row.feet_left, order_number: null});
    return answer({data: {film: row.film, color: row.color, left: row.feet_left}, error: null});
  },
  functions: {invoke: (name, options) => {
    const body = JSON.parse(JSON.stringify(options.body)); __calls.push([name, body]);
    const action = name === 'lettering-file' ? 'file' : body.action;
    const said = __reply[action];
    if (said === 'down') return answer({data: null, error: {message: 'stand-in'}});
    if (said && said.refuse) return answer(refusal(said.refuse));
    if (action === 'file') return answer({data: new Blob(['%%PDF-1.7 stand-in'], {type: 'application/pdf'}), error: null});
    if (action === 'sync') return answer({data: {board: __board, colors: {220: ['White', 'Black'], 225: ['Gloss Black'], 651: ['Black', 'Gold', 'Powder Blue']}, half_down_over: 500}, error: null});
    const row = __db.lettering_orders.find(r => r.id === body.order);
    if (said && said.error) return answer({data: {ok: false, error: said.error}, error: null});
    if (action === 'check') return new Promise(done => setTimeout(() => {
      (__db.lettering_payments || []).filter(p => p.order_id === body.order).forEach(p => {
        const back = __refunds[p.payment_intent];
        if (back !== undefined && back !== p.refunded) Object.assign(p, {refunded: back, state: back >= p.total ? 'refunded' : 'part refunded'});
      });
      done({data: {ok: true}, error: null});
    }, __slow));
    if (row && action === 'price') Object.assign(row, {price_cents: Math.round(body.price * 100), ship_cents: Math.round(body.shipping * 100), due_part: null, linked_at: null});
    if (row && action === 'link') Object.assign(row, {due_part: {half: 'deposit', all: 'full', rest: 'balance'}[body.part], linked_at: '2026-12-28T19:15:00Z'});
    if (row && action === 'record') __db.lettering_payments.push({order_id: row.id, part: 'other', how: body.how, mode: 'live', amount: Math.round(body.amount * 100), shipping: 0, tax: 0,
      total: Math.round(body.amount * 100), state: 'paid', refunded: 0, problem: null, payment_intent: null, paid_at: '2026-12-28T19:20:00Z'});
    if (row && action === 'move') row.card_list = body.list;
    if (row && action === 'accept') { row.accepted_at = '2026-12-27T15:00:00Z'; row.card_list = 'L1'; row.vinyl_taken_at = row.accepted_at; }
    if (row && action === 'cancel') { row.cancelled_at = '2026-12-27T15:00:00Z'; row.card_list = 'L6'; row.vinyl_returned_at = row.cancelled_at; }
    if (row && action === 'resend') row[body.what] = {state: 'sent'};
    if (row && (action === 'retry' || action === 'remake')) Object.assign(row, {card_id: 'new', card_url: 'https://trello.com/c/new', card_list: 'L0', card_state: 'ok', card_done: true, card_error: null, files: [{piece: 1}]});
    return answer({data: {ok: true, error: null}, error: null});
  }}
};
Object.defineProperty(window, 'supabase', {configurable: true, get: () => ({createClient: () => client}), set: () => {}});
HTMLAnchorElement.prototype.click = (was => function () { if (this.download) { __downloads.push([this.download, this.href.slice(0, 5)]); return; } return was.call(this); })(HTMLAnchorElement.prototype.click);
window.q = s => document.querySelector(s);
window.qa = s => [...document.querySelectorAll(s)];
window.job = n => q('#loJob' + n);
window.seen = e => !!e && e.checkVisibility({visibilityProperty: true}) && !!(e.offsetWidth || e.offsetHeight);
"""

OWNER = {"id": "owner-1", "email": "owner@example.test", "app_metadata": {"role": "owner"}}
OTHER = {"id": "other-1", "email": "other@example.test", "app_metadata": {"provider": "email"}, "user_metadata": {"role": "owner"}}


class Stand(sip.Site):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        http.server.SimpleHTTPRequestHandler.end_headers(self)


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + label + ("" if ok or detail == "" else " -- " + str(detail)[:400]), flush=True)


class Page:
    def __init__(self, base):
        self.base = base
        self.br = sip.Browser(1280, 900)
        self.br.ws.call("Network.enable")
        self.br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
        board = {"ok": True, "lists": [{"id": "L%d" % i, "name": name} for i, name in enumerate(LISTS)],
                 "accepted": ["L1", "L2", "L3", "L4", "L5"], "cancelled": "L6"}
        self.br.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": HOOK % {"db": json.dumps(shop()), "board": json.dumps(board)}})

    def ev(self, js, wait=False):
        return self.br.ev(js, wait)

    def size(self, width, height, phone=False):
        self.br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": phone})

    def until(self, js, what, seconds=15):
        end = time.time() + seconds
        while time.time() < end:
            try:
                if self.br.ev(js):
                    return
            except RuntimeError:     # the old document is being replaced
                pass
            time.sleep(0.05)
        raise RuntimeError("the page did not %s" % what)

    def open(self, who=OWNER, page="lettering-orders.html", ready=None, preset=None):
        self.br.ws.call("Page.navigate", {"url": "about:blank"})
        self.until("location.href === 'about:blank'", "close")
        self.br.ws.call("Page.navigate", {"url": self.base + "/index.html?blank"})
        self.until("location.pathname === '/index.html' && document.readyState !== 'loading'", "open the site")
        self.ev("localStorage.setItem('__who', %s)" % json.dumps(json.dumps(who)) if who else "localStorage.removeItem('__who')")
        self.ev("localStorage.setItem('__preset', %s)" % json.dumps(json.dumps(preset or {})))
        self.br.ws.call("Page.navigate", {"url": "%s/%s" % (self.base, page)})
        self.until("document.readyState === 'complete' && location.pathname === '/%s'" % page, "load")
        if ready is None and page == "lettering-orders.html":
            ready = "!!job(1012)" if who is OWNER else "q('#loGate').textContent === 'This page is for the shop owner.'"
        if ready:
            self.until(ready, "become ready")
        time.sleep(0.2)

    def calls(self, name=None):
        got = self.ev("__calls")
        return [c for c in got if name is None or c[0] == name]

    def idle(self):
        """Waits for the action and the read after it."""
        time.sleep(0.25)
        self.until("!q('[aria-busy=true]') && /^Read /.test(q('#loStatus').textContent)", "finish")

    def press(self, selector):
        self.ev("(() => { const e = %s; if (!e) throw new Error('no element'); e.click(); })()" % selector)

    def errors(self):
        blocked = [p.strip("*") for p in BLOCK]
        return [e for e in self.ev("window.__errs") if not (e.startswith("http") and any(b in e for b in blocked))]


def button(number, name):
    return "job(%d).querySelector('[data-act=%s]')" % (number, name)


def sec_access(page):
    for who, label in ((None, "signed out"), (OTHER, "another account")):
        page.open(who)
        got = page.ev("({gate: q('#loGate').textContent, shown: seen(q('#loGate')), page: seen(q('#loPage')), jobs: qa('.lo-job').length, "
                      "calls: __calls.length, reads: __reads.filter(r => r[0] !== 'profiles').length, text: document.body.textContent.includes('pat1012@')})")
        check("%s: the page says it is for the shop owner and shows nothing else" % label,
              got == {"gate": "This page is for the shop owner.", "shown": True, "page": False, "jobs": 0, "calls": 0, "reads": 0, "text": False}, got)
        check("%s: no error on the page" % label, not page.errors(), page.errors())
    page.open(OWNER)
    check("the owner sees the jobs and the vinyl", page.ev("seen(q('#loPage')) && !seen(q('#loGate')) && qa('.lo-job').length === 8"))
    check("the owner's page: no error", not page.errors(), page.errors())
    page.ev("__signIn(null)")
    page.until("!seen(q('#loPage'))", "close on sign-out")
    check("signing out takes every job off the page", page.ev("qa('.lo-job').length === 0 && !document.body.textContent.includes('pat1012@') && seen(q('#loGate'))"))
    page.ev("__signIn(%s)" % json.dumps(OWNER))
    page.until("!!job(1012)", "open on sign-in")
    check("signing in as the owner on the page brings them", page.ev("seen(q('#loPage'))"))
    head = page.ev("({robots: (q('meta[name=robots]') || {}).content, title: document.title, h1: q('h1').textContent})")
    check("noindex, titled Jobs and vinyl", head == {"robots": "noindex, nofollow", "title": "Jobs and vinyl | ChemCalc", "h1": "Jobs and vinyl"}, head)
    sitemap = (Path(SITE) / "sitemap.xml").read_text(encoding="utf-8")
    nav = (Path(SITE) / "Library" / "nav.lbi").read_text(encoding="utf-8")
    check("in no menu and not in the sitemap", "lettering-orders" not in sitemap and "lettering-orders" not in nav)


def sec_account(page):
    """The way in from My Account."""
    for who, label, shown in ((OWNER, "the owner", True), (OTHER, "another account", False)):
        page.open(who, page="privacy.html", ready="typeof openAccountModal === 'function' && !!q('.nav-auth-name')")
        page.press("q('.nav-auth-name')")
        page.until("!!q('#profileOwnerLink')", "open My Account")
        time.sleep(0.3)
        got = page.ev("(() => { const a = q('#profileOwnerLink a'); return [seen(q('#profileOwnerLink')), a.textContent, a.getAttribute('href')]; })()")
        check("My Account %s the link for %s" % ("shows" if shown else "does not show", label),
              got == [shown, "Jobs and vinyl", "/lettering-orders.html"], got)


def sec_jobs(page):
    page.open(OWNER)
    heads = page.ev("qa('#loLists > .lo-group > .lo-group-title h3, #loLists > .lo-group > h3').map(e => e.textContent)")
    check("the jobs stand in the board's lists and order, with those off the board first and last",
          heads == ["Not on the board (1)", "Need To Estimate (1)", "Estimate Approved (2)", "Cancelled (1)", "Archived (1)", "Card deleted or closed (2)"], heads)
    check("Archived is folded away", page.ev("(() => { const d = qa('details.lo-group'); return d.length === 1 && !d[0].open && !seen(job(1006)); })()"))
    check("newest first in a list", page.ev("qa('.lo-group').find(g => g.textContent.startsWith('Estimate Approved')).querySelectorAll('.lo-job').length === 2 && "
                                             "[...qa('.lo-group').find(g => g.textContent.startsWith('Estimate Approved')).querySelectorAll('.lo-job')].map(j => j.id).join() === 'loJob1012,loJob1007'"))
    got = page.ev("(() => { const j = job(1012), t = j.textContent; return {title: j.querySelector('h4').textContent, "
                  "links: [...j.querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href').slice(0, 40), a.target]), "
                  "has: ['Dec 5', 'Ship it to me', 'ZIP 11777', 'Boat name: Second Wind', '60 x 9 in, capitals 8 in, 1 set, $185', "
                  "'Colors: Letters Black; Outline 1 Gold. Font: Anton', 'Total: $197', 'Vinyl taken off: Black (651) 5.3 ft.'].filter(s => !t.includes(s))}; })()")
    check("a job shows its number, date, customer, delivery, pieces, colors, price and feet", got["title"] == "L-1012, Pat Sample" and got["has"] == [], got)
    links = {l[0]: l for l in got["links"]}
    check("tap to email and tap to call", links["pat1012@example.test"][1] == "mailto:pat1012@example.test" and links["(631) 555-0100"][1] == "tel:6315550100", got["links"])
    check("Open card and Open design open in a new tab",
          links["Open card"][1] == "https://trello.com/c/card1012" and links["Open card"][2] == "_blank" and "/lettering.html#d=" in page.ev("[...job(1012).querySelectorAll('a')].find(a => a.textContent === 'Open design').href")
          and links["Open design"][2] == "_blank", got["links"])
    design = page.ev("(() => { const h = [...job(1012).querySelectorAll('a')].find(a => a.textContent === 'Open design').href.split('#d=')[1]; "
                     "return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(h.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))); })()")
    check("the design link holds the piece's design", design == shop()["lettering_orders"][0]["pieces"][0]["design"], design)
    page.press(button(1012, "file"))
    page.idle()
    check("Cut file asks for the file again and downloads it",
          page.ev("__downloads") == [["L-1012 1 Second Wind cut.pdf", "blob:"]] and page.calls("lettering-file")[-1][1] == {"design": design}, page.ev("__downloads"))
    check("a price request says Accept order; an order does not",
          page.ev("!!job(1011).querySelector('[data-act=accept]') && !job(1012).querySelector('[data-act=accept]') && job(1011).textContent.includes('Price request') "
                  "&& job(1011).textContent.includes('We install it') && job(1011).textContent.includes('Message: Where on the boat?') "
                  "&& job(1011).textContent.includes('Vinyl needed, nothing taken off yet')"))
    check("a cancelled order says so and cannot be cancelled again",
          page.ev("job(1005).textContent.includes('Cancelled') && !job(1005).querySelector('[data-act=cancel]') && job(1005).textContent.includes('Vinyl put back')"))
    troubles = page.ev("[...job(1010).querySelectorAll('.lo-problem span')].map(s => s.textContent)")
    check("what did not happen is named: both emails, the file, the card",
          troubles == ["Email not sent: the thank-you to the customer.", "Email not sent: the order email to you.",
                       "Piece 1 file not made: no file within 60 seconds.", "Not on the board yet: the board did not answer."], troubles)
    check("a deleted and a closed card are named, with Make the card again",
          page.ev("job(1009).textContent.includes('The card was deleted in Trello.') && !!job(1009).querySelector('[data-act=remake]') && "
                  "job(1008).textContent.includes('The card was closed in Trello.') && !!job(1008).querySelector('[data-act=remake]') && !job(1009).querySelector('.lo-move')"))
    check("a job with nothing wrong shows no warning", page.ev("!job(1012).querySelector('.lo-problem')"))
    check("jobs: no error on the page", not page.errors(), page.errors())


def sec_actions(page):
    page.open(OWNER)
    syncs = lambda: len([c for c in page.calls("lettering-order") if c[1]["action"] == "sync"])
    sent = lambda: [c[1] for c in page.calls("lettering-order") if c[1]["action"] != "sync"]
    ident = lambda n: "00000000-0000-4000-8000-%012d" % n
    check("the board is read when the page opens", syncs() == 1, syncs())
    page.press("q('#loRefresh')")
    page.idle()
    check("and with Refresh", syncs() == 2, syncs())
    time.sleep(3.2)
    page.ev("window.dispatchEvent(new Event('focus'))")
    page.idle()
    check("and on coming back to the page", syncs() == 3, syncs())

    page.ev("(() => { const s = job(1012).querySelector('select'); s.value = 'L2'; })()")
    check("Move to offers the board's lists", page.ev("[...job(1012).querySelectorAll('select option')].map(o => o.textContent)") == LISTS)
    page.press(button(1012, "move"))
    page.idle()
    check("Move sends the list and the job moves to it",
          sent()[-1] == {"action": "move", "order": ident(1012), "list": "L2"} and page.ev("job(1012).closest('.lo-group').textContent.startsWith('In Progress')"), sent()[-1:])
    page.press(button(1011, "accept"))
    page.idle()
    check("Accept order accepts", sent()[-1] == {"action": "accept", "order": ident(1011)} and page.ev("job(1011).textContent.includes('Accepted') && !job(1011).querySelector('[data-act=accept]')"), sent()[-1:])

    page.press(button(1012, "cancel"))
    asked = page.ev("({shown: seen(q('#loAsk')), title: q('#loAskTitle').textContent, focus: document.activeElement.id})")
    check("Cancel order asks first", asked == {"shown": True, "title": "Cancel order L-1012?", "focus": "loAskNo"}, asked)
    before = len(sent())
    page.press("q('#loAskNo')")
    check("Go back cancels nothing", len(sent()) == before and page.ev("!seen(q('#loAsk'))"))
    page.press(button(1012, "cancel"))
    page.press("q('#loAskYes')")
    page.idle()
    check("saying yes cancels it", sent()[-1] == {"action": "cancel", "order": ident(1012)} and page.ev("job(1012).textContent.includes('Cancelled')"), sent()[-1:])

    for what, label in (("thanks", "the thank-you"), ("shop", "the order email")):
        page.press(button(1010, what))
        page.idle()
        check("Send again sends %s" % label, sent()[-1] == {"action": "resend", "order": ident(1010), "what": what}
              and page.ev("!job(1010).querySelector('[data-act=%s]')" % what), sent()[-1:])
    page.ev("__reply.retry = {error: 'Not on the board yet: the board did not answer'}")
    page.press(button(1010, "retry"))
    page.idle()
    said = page.ev("(() => { const a = job(1010).querySelector('.lo-problem[role=alert]'); return a && [a.querySelector('span').textContent, !!a.querySelector('button')]; })()")
    check("what fails says so in plain words, with a button that tries again", said == ["Not on the board yet: the board did not answer", True], said)
    page.ev("delete __reply.retry")
    page.press("job(1010).querySelector('.lo-problem[role=alert] button')")
    page.idle()
    check("that button tries again, and the job reaches the board",
          sent()[-1] == {"action": "retry", "order": ident(1010)} and page.ev("!!job(1010).querySelector('.lo-move') && !job(1010).querySelector('.lo-problem')"), sent()[-1:])
    page.press(button(1009, "remake"))
    page.idle()
    check("Make the card again makes it", sent()[-1] == {"action": "remake", "order": ident(1009)} and page.ev("!job(1009).querySelector('[data-act=remake]')"), sent()[-1:])

    page.ev("__reply.file = {refuse: 'This design is too wide for a file.'}")
    page.press(button(1012, "file"))
    page.idle()
    check("a file that cannot be made is said in the function's words",
          page.ev("job(1012).querySelector('.lo-problem[role=alert] span').textContent") == "This design is too wide for a file.")
    page.ev("__reply.file = 'down'")
    page.press("job(1012).querySelector('.lo-problem[role=alert] button')")
    page.idle()
    check("and a function that does not answer is said plainly",
          page.ev("job(1012).querySelector('.lo-problem[role=alert] span').textContent") == "it did not answer. Check the connection.")

    before = len(page.calls())
    page.press(button(1008, "delete"))
    check("Delete asks first, and says the card and the vinyl stay",
          page.ev("seen(q('#loAsk')) && q('#loAskText').textContent.includes('The card and the vinyl stay as they are.')"))
    page.press("q('#loAskYes')")
    page.idle()
    after = [c for c in page.calls()[before:] if c[1].get("action") != "sync"]
    check("Delete takes the order off the page and the database and touches no card or vinyl",
          page.ev("!job(1008) && !__db.lettering_orders.some(r => r.number === 1008)") and after == [], after)

    page.ev("__board = {ok: false, error: 'The board could not be read.'}")
    page.press("q('#loRefresh')")
    page.idle()
    check("with the board away the jobs still show, and the page says so with Try again",
          page.ev("seen(q('#loTrouble')) && q('#loTroubleText').textContent === 'The board could not be read.' && !!job(1012) && !job(1012).querySelector('.lo-move') "
                  "&& qa('#loLists h3')[0].textContent.startsWith('All jobs')"))
    page.ev("__reply.sync = 'down'")
    page.press("q('#loTroubleAgain')")
    page.idle()
    check("and with the function away", page.ev("q('#loTroubleText').textContent.startsWith('The board could not be read: it did not answer') && !!job(1012)"))
    page.ev("__reply.tables = 'fail'")
    page.press("q('#loRefresh')")
    page.until("q('#loTroubleText').textContent.startsWith('The page could not be read')", "say the database is away")
    check("a database that does not answer is said, with Try again", page.ev("seen(q('#loTroubleAgain'))"))
    page.ev("__reply = {}; __board.ok = true")
    check("actions: no error on the page", not page.errors(), page.errors())


def sec_vinyl(page):
    page.open(OWNER)
    rows = page.ev("qa('#loColors li').map(li => [...li.children].map(c => c.textContent))")
    check("every color with its feet left, Order more below the reorder point and short below zero",
          rows == [["Black (651)", "24.7 ft left"], ["Gold (651)", "4.2 ft left", "Order more"], ["White (220)", "3 ft short"]], rows)
    changed = page.ev("qa('#loChanges li').map(li => li.textContent)")
    check("the last changes are listed", len(changed) == 2 and "Black (651), Order L-1012, -5.3 ft, 24.7 ft left" in changed[0]
          and "Roll added, +30 ft, 30 ft left" in changed[1], changed)
    options = page.ev("['#loRollColor', '#loOtherColor', '#loSetColor'].map(s => qa(s + ' option').map(o => o.textContent))")
    check("a roll can be any film and color; feet are used or measured only on a listed one",
          "Powder Blue (651)" in options[0] and "Gloss Black (225)" in options[0] and len(options[1]) == 4 and options[1] == options[2], options)

    def fill(form, color, feet, **more):
        page.ev("(() => { const f = q('%s').elements; f.namedItem('color').value = %s; f.namedItem('feet').value = %s; %s"
                "q('%s').querySelector('button[type=submit]').click(); })()"
                % (form, json.dumps(color), json.dumps(str(feet)), "".join("f.namedItem('%s').value = '%s'; " % kv for kv in more.items()), form))
        time.sleep(0.4)
        return [page.calls("rpc lettering_stock")[-1][1] if page.calls("rpc lettering_stock") else None,
                page.ev("q('%s .lo-said').textContent" % form)]

    got = fill("#loRollForm", "651|Powder Blue", 50)
    check("Add a roll adds it", got == [{"p_film": 651, "p_color": "Powder Blue", "p_kind": "roll", "p_feet": 50, "p_roll_width": None, "p_reorder_point": None},
                                        "Saved: Powder Blue (651) has 50 ft."], got)
    got = fill("#loRollForm", "651|Black", 10, width=24, reorder=8)
    check("with its own width and reorder point when given", got[0]["p_roll_width"] == 24 and got[0]["p_reorder_point"] == 8, got[0])
    got = fill("#loOtherForm", "651|Gold", 2.2)
    check("Used on another job takes it off", got == [{"p_film": 651, "p_color": "Gold", "p_kind": "other", "p_feet": 2.2}, "Saved: Gold (651) has 2 ft."], got)
    got = fill("#loSetForm", "220|White", 0)
    check("Set what's left sets it, zero included", got == [{"p_film": 220, "p_color": "White", "p_kind": "measured", "p_feet": 0}, "Saved: White (220) has 0 ft."], got)
    page.until("qa('#loColors li').length === 4", "read the colors again")
    check("the list shows the new numbers", "2 ft left" in page.ev("q('#loColors').textContent"))
    before = len(page.calls("rpc lettering_stock"))
    page.ev("q('#loOtherForm button[type=submit]').click()")
    time.sleep(0.2)
    check("an empty form sends nothing", len(page.calls("rpc lettering_stock")) == before)
    page.ev("__reply.rpc = 'no such color'")
    got = fill("#loSetForm", "651|Black", 5)
    check("a change that is not saved says so and can be pressed again",
          got[1] == "Not saved: no such color. Press the button to try again." and page.ev("!q('#loSetForm button[type=submit]').disabled && q('#loSetForm input[name=feet]').value === '5'"), got[1])
    how = page.ev("(() => { const d = q('.lo-how'); return [d.open, d.querySelector('summary').textContent]; })()")
    check("How this works is folded", how == [False, "How this works"], how)
    check("vinyl: no error on the page", not page.errors(), page.errors())

    # a color no one entered, one the owner's roll of was used up, and one an order still needs
    def stock(colors, changes, **reply):
        db = dict(shop(), lettering_colors=colors, lettering_stock_changes=changes)
        page.open(OWNER, preset={"db": db, "reply": reply})
        return page.ev("qa('#loColors li').map(li => li.children.length ? [...li.children].map(c => c.textContent) : li.textContent)")

    color = lambda film, name, left: {"film": film, "color": name, "roll_width": 30, "feet_left": left, "reorder_point": 6}
    change = lambda i, film, name, kind: {"id": i, "created_at": "2026-12-19T15:00:00Z", "film": film, "color": name, "kind": kind, "feet": 1,
                                          "left_after": 0, "order_number": None}
    colors = [color(651, "Black", 24.7), color(651, "Teal", 0), color(651, "Red", 0), color(751, "Red", 0), color(220, "White", -3)]
    # the roll of Red on 651 is older than the changes the page lists
    changes = [change(100 - i, 651, "Teal", "order" if i % 2 else "cancel") for i in range(25)] + [change(2, 651, "Red", "roll"), change(1, 751, "Red", "order")]
    got = stock(colors, changes)
    check("vinyl: a color never entered is left out; one used up says Order more, one an order needs says short",
          got == [["Black (651)", "24.7 ft left"], ["Red (651)", "0 ft left", "Order more"], ["White (220)", "3 ft short"]], got)
    picks = page.ev("['#loOtherColor', '#loSetColor'].map(s => qa(s + ' option').map(o => o.textContent))")
    check("vinyl: the pick lists still hold every color", all("Teal (651)" in p and "Red (751)" in p and len(p) == 6 for p in picks), picks)
    for kind in ("other", "measured"):
        got = stock([color(651, "Teal", 0)], [change(1, 651, "Teal", kind)])
        check("vinyl: a change of kind %s keeps a color listed" % kind, got == [["Teal (651)", "0 ft left", "Order more"]], got)
    got = stock([color(651, "Teal", 0)], [change(1, 651, "Teal", "order")])
    check("vinyl: with no color left to show the list says it is empty", got == ["No colors listed yet. Add a roll to list one."], got)
    got = stock(colors, changes, entered="fail")
    check("vinyl: when what was entered cannot be read every color is listed", len(got) == 5 and not page.ev("!q('#loTrouble').hidden"), got)


LAYOUT = r"""(() => {
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  const main = q('.lo-main').getBoundingClientRect();
  const out = qa('.lo-main *').filter(seen).filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < main.left - 0.5 || r.right > main.right + 0.5); })
    .map(e => e.tagName + '.' + e.className).slice(0, 5);
  const small = qa('.lo-main button, .lo-main a.mp-btn, .lo-main select, .lo-main input, .lo-contact a').filter(seen)
    .filter(e => e.getBoundingClientRect().height < 43.5).map(e => e.textContent || e.id).slice(0, 5);
  return {over, out, small};
})()"""


# Every piece of text that shows, against the first painted color behind it: [text, ratio] for those under 4.5.
CONTRAST = r"""(() => {
  const channel = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const parts = c => c.match(/[\d.]+/g).map(Number);
  const light = c => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
  const behind = e => { for (; e; e = e.parentElement) { const c = parts(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] > 0.5) return c; } return [255, 255, 255]; };
  const poor = [];
  for (const e of qa('.lo-main *, #loAsk *')) {
    const own = [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
    if (!own || !seen(e) || e.tagName === 'OPTION') continue;
    const x = light(parts(getComputedStyle(e).color)), y = light(behind(e));
    const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    if (ratio < 4.5) poor.push([own.slice(0, 30), Math.round(ratio * 10) / 10]);
  }
  return poor.slice(0, 8);
})()"""


def sec_reading(page):
    page.size(390, 900, True)
    page.open(OWNER)
    page.ev("qa('details').forEach(d => d.open = true)")
    time.sleep(0.2)
    got = page.ev(CONTRAST)
    check("every word on the page can be read against what is behind it", got == [], got)
    page.press(button(1012, "cancel"))
    time.sleep(0.2)
    got = page.ev(CONTRAST)
    check("and in the question before cancelling", got == [], got)
    page.size(1280, 900)


def sec_layout(page):
    for width in (320, 390, 768, 1280):
        page.size(width, 900, width < 500)
        page.open(OWNER)
        page.ev("qa('details').forEach(d => d.open = true)")
        time.sleep(0.2)
        got = page.ev(LAYOUT)
        check("%d px: nothing runs off the side and every button is tall enough to tap" % width, got == {"over": 0, "out": [], "small": []}, got)


def shots(page, folder):
    folder.mkdir(parents=True, exist_ok=True)
    for width, phone in ((1280, False), (390, True)):
        page.size(width, 900, phone)
        page.open(OWNER)
        height = page.ev("Math.ceil(document.documentElement.scrollHeight)")
        page.size(width, height, phone)
        time.sleep(0.4)
        data = page.br.ws.call("Page.captureScreenshot", {"format": "png"})["data"]
        out = folder / ("owner-%d.png" % width)
        out.write_bytes(base64.b64decode(data))
        print("shot", out, height)
        page.size(width, 900, phone)
        open_money(page)
        picture(page, "job(1021)", folder / ("money_%d.png" % width))
        page.ev("job(1022).closest('details').open = true")
        picture(page, "job(1022).closest('details')", folder / ("not_paid_yet_%d.png" % width))


def payment(number, **more):
    """One row of the payments table."""
    row = {"order_id": "00000000-0000-4000-8000-%012d" % number, "part": "full", "how": "stripe", "mode": "live", "amount": 28500, "shipping": 0,
           "tax": 1853, "total": 30353, "state": "paid", "refunded": 0, "problem": None, "payment_intent": "pi_%d" % number, "paid_at": "2026-12-28T19:15:00Z"}
    row.update(more)
    return row


def money_shop():
    """Orders with money on them, as the tables hold them once the payment columns are there."""
    def priced(number, name, **more):
        base = {"fulfill": "install", "price_cents": 57000, "ship_cents": 0, "waiting": False, "due_part": None, "linked_at": None,
                "origin": "https://chemcalc.co", "totals": {"total": "$570 before tax", "shipping": None}}
        base.update(more)
        return order(number, name, **base)
    rows = [
        priced(1020, "Pat Sample", kind="request", card_list="L0"),
        priced(1021, "Robin Half", due_part="deposit", linked_at="2026-12-28T15:00:00Z"),
        priced(1022, "Sam Waiting", fulfill="ship", waiting=True, price_cents=15000, ship_cents=1500, card_id=None, card_url=None, card_list=None,
               card_done=False, thanks=None, shop=None, files=[], done_at=None, vinyl_taken_at=None, origin="https://testing.chemcalc.co",
               totals={"total": "$165 before tax", "shipping": 15}),
        priced(1023, "Casey Cancelled", card_list="L6", cancelled_at="2026-12-29T15:00:00Z", price_cents=17000),
        priced(1024, "Drew Check", price_cents=32000),
        priced(1025, "Alex Exact", fulfill="ship", price_cents=None, ship_cents=None, totals={"total": "$320 before tax", "shipping": 12}),
        priced(1026, "Jo Range", price_cents=None, ship_cents=None, totals={"total": "$300 to $400 before tax", "shipping": None}),
    ]
    payments = [
        payment(1021, part="deposit"),
        payment(1023, amount=17000, tax=1190, total=18190),
        payment(1024, mode="test", amount=32000, tax=2080, total=34080, state="check", problem="this part was already paid"),
    ]
    return rows, payments


def open_money(page):
    page.open(OWNER)
    rows, payments = money_shop()
    page.ev("__db.lettering_orders = %s; __db.lettering_payments = %s; 1" % (json.dumps(rows), json.dumps(payments)))
    page.press("q('#loRefresh')")
    page.until("!!job(1020) && /^Read /.test(q('#loStatus').textContent)", "show the money orders")
    time.sleep(0.3)


def sec_money(page):
    open_money(page)
    ident = lambda n: "00000000-0000-4000-8000-%012d" % n
    block = lambda n: page.ev("(() => { const m = job(%d).querySelector('.lo-money'); if (!m) return null; "
                              "const t = s => [...m.querySelectorAll(s)].filter(seen).map(e => e.textContent); "
                              "return {lines: t(':scope > p'), paid: t('.lo-paid li'), links: t('.lo-links .lo-small'), buttons: t('.lo-links button'), "
                              "price: (m.querySelector('[name=price]') || {value: null}).value, shipping: (m.querySelector('[name=shipping]') || {value: null}).value, "
                              "warn: t('.lo-problem span'), open: [...m.querySelectorAll('a')].map(a => a.getAttribute('href'))}; })()" % n)
    asked = lambda: page.ev("[q('#loAskTitle').textContent, q('#loAskText').textContent, q('#loAskYes').textContent]")
    since = lambda before: [c[1] for c in page.calls()[before:] if c[1].get("action") != "sync"]
    type_in = lambda n, name, value: page.ev("(() => { const i = job(%d).querySelector('[name=%s]'); i.value = %s; i.dispatchEvent(new Event('input', {bubbles: true})); })()" % (n, name, json.dumps(value)))

    got = block(1020)
    check("money: a job over $500 shows its price and what is left, and offers half down or all of it",
          got["lines"] == ["Price before tax: $570.00", "Left: $570.00 before tax"] and got["price"] == "570" and got["shipping"] is None
          and got["buttons"] == ["Half down: $285.00", "All of it: $570.00"], got)
    before = len(page.calls())
    page.press(button(1020, "link-half"))
    check("money: sending a link asks first, with the amount", asked() == ["Send Pat a payment link for $285.00 plus tax?", "It goes by email to pat1020@example.test.", "Send"], asked())
    page.press("q('#loAskNo')")
    check("money: going back sends nothing", since(before) == [])
    page.press(button(1020, "link-half"))
    page.press("q('#loAskYes')")
    page.idle()
    got = block(1020)
    check("money: the link is sent, and the job says when, with Send again",
          since(before) == [{"action": "link", "order": ident(1020), "part": "half"}] and got["links"][0] == "Link sent, Dec 28, 2:15 PM"
          and got["buttons"] == ["Send again", "All of it: $570.00"], [since(before), got])

    type_in(1020, "price", "480.5")
    got = block(1020)
    check("money: at $500 or less there is one amount", got["buttons"] == ["Send payment link: $480.50"] and not any("Link sent" in x for x in got["links"]), got)
    page.ev("window.dispatchEvent(new Event('focus'))")
    time.sleep(3.3)
    page.ev("window.dispatchEvent(new Event('focus'))")
    page.idle()
    check("money: what is typed stays when the page is read again", block(1020)["price"] == "480.5", block(1020))
    before = len(page.calls())
    page.press(button(1020, "link-all"))
    page.press("q('#loAskYes')")
    page.idle()
    check("money: a price that was typed is saved before its link goes out",
          since(before) == [{"action": "price", "order": ident(1020), "price": 480.5, "shipping": 0}, {"action": "link", "order": ident(1020), "part": "all"}], since(before))

    got = block(1021)
    check("money: a half that was paid is listed with its tax, total and date, and the rest is offered",
          got["paid"] == ["Half down by card: amount $285.00, tax $18.53, total $303.53. Dec 28, 2:15 PM.Open payment"]
          and got["lines"] == ["Price before tax: $570.00", "Left: $285.00 before tax"] and got["buttons"] == ["Send payment link: $285.00"]
          and got["links"] == [] and got["open"] == ["https://dashboard.stripe.com/payments/pi_1021"], got)
    before = len(page.calls())
    page.press(button(1021, "link-rest"))
    page.press("q('#loAskYes')")
    page.idle()
    check("money: the rest is sent as the rest", since(before) == [{"action": "link", "order": ident(1021), "part": "rest"}], since(before))

    before = len(page.calls())
    page.press("q('#loRefresh')")
    page.idle()
    got = [c["order"] for c in since(before) if c["action"] == "check"]
    check("money: Refresh asks Stripe about the jobs paid by card", sorted(got) == [ident(1021), ident(1023), ident(1024)], got)
    page.ev("(() => { const a = job(1021).querySelector('.lo-money a'); a.addEventListener('click', e => e.preventDefault()); a.click(); })()")
    time.sleep(3.3)
    before = len(page.calls())
    page.ev("window.dispatchEvent(new Event('focus'))")
    page.idle()
    got = [(c["action"], c["order"]) for c in since(before)]
    check("money: coming back asks about the payment that was opened", got == [("check", ident(1021))], got)

    groups = page.ev("qa('#loLists h3').map(e => e.textContent)")
    check("money: an unpaid shipped order waits in a folded group, last",
          groups[-1] == "Not paid yet (1)" and page.ev("!!job(1022).closest('details.lo-group') && !job(1022).closest('details').open"), groups)
    page.ev("job(1022).closest('details').open = true")
    got = block(1022)
    acts = page.ev("[...job(1022).querySelectorAll('[data-act]')].map(e => e.getAttribute('data-act'))")
    check("money: it offers a payment link and Delete, and nothing that needs it paid",
          "link-all" in acts and "delete" in acts and not {"accept", "cancel", "retry", "move", "thanks", "shop", "files"} & set(acts)
          and got["price"] == "150" and got["shipping"] == "15" and got["buttons"] == ["Send payment link: $165.00"], [acts, got])
    check("money: a test order is called one", page.ev("job(1022).querySelector('.lo-flags').textContent.includes('Test order')"))
    before = len(page.calls())
    page.press(button(1022, "delete"))
    check("money: deleting it says its payment page is closed", "It was not paid. Its payment page is closed" in asked()[1], asked())
    page.press("q('#loAskYes')")
    page.idle()
    check("money: it is cancelled first, then deleted", since(before) == [{"action": "cancel", "order": ident(1022)}]
          and page.ev("!job(1022) && !__db.lettering_orders.some(r => r.number === 1022)"), since(before))

    got = block(1023)
    check("money: a cancelled job that was paid says it was not refunded, with the payment to open",
          got["warn"] == ["This does not refund the $181.90. Refund it in Stripe."] and got["buttons"] == []
          and "https://dashboard.stripe.com/payments/pi_1023" in got["open"] and got["price"] is None, got)
    page.press(button(1021, "cancel"))
    got = page.ev("[q('#loAskText').textContent, [...q('#loAskText').querySelectorAll('a')].map(a => a.href)]")
    check("money: cancelling a paid job says so before it is done",
          got[0].endswith("This does not refund the $303.53. Refund it in Stripe. Open payment") and got[1] == ["https://dashboard.stripe.com/payments/pi_1021"], got)
    ring = []
    for _ in range(3):
        page.ev("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true}))")
        ring.append(page.ev("document.activeElement.textContent"))
    check("money: Tab stays in the question and reaches its link", ring == [page.ev("q('#loAskYes').textContent"), "Open payment", "Go back"], ring)
    page.press("q('#loAskNo')")

    got = block(1024)
    row = page.ev("job(1024).querySelector(':scope > .lo-problem span').textContent")
    check("money: a payment that needs a look says why, and no link goes out until then",
          row == "TEST PAYMENT: $340.80 arrived and needs a look: this part was already paid." and got["buttons"] == []
          and got["links"] == ["A payment needs a look before another link goes out."] and got["open"] == [] and "TEST PAYMENT" in got["paid"][0], [row, got])

    got, other = block(1025), block(1026)
    check("money: one exact price is filled in, shipping apart", got["price"] == "308" and got["shipping"] == "12" and got["lines"] == ["No final price yet."]
          and got["buttons"] == ["Send payment link: $320.00"], got)
    check("money: a range is left empty, with no link until a price is typed",
          other["price"] == "" and other["buttons"] == [] and other["links"] == ["Type the final price to send a payment link."], other)

    before = len(page.calls())
    page.ev("(() => { const d = job(1020).querySelector('.lo-record'); d.open = true; })()")
    said = page.ev("job(1020).querySelector('.lo-record p').textContent")
    ways = page.ev("[...job(1020).querySelectorAll('.lo-record option')].map(o => o.value)")
    page.ev("(() => { const d = job(1020).querySelector('.lo-record'); d.querySelector('select').value = 'check'; d.querySelector('[name=amount]').value = '100'; d.querySelector('[data-act=record]').click(); })()")
    question = asked()
    page.press("q('#loAskYes')")
    page.idle()
    got = block(1020)
    check("money: a payment made another way is recorded after asking, with the reminder about tax",
          said == "Include the sales tax you collected in your own records." and ways == ["cash", "check", "zelle", "venmo", "cashapp", "paypal", "other"]
          and question[0] == "Record $100.00 paid by check?" and since(before) == [{"action": "record", "order": ident(1020), "amount": 100, "how": "check"}]
          and got["paid"] == ["A part by check: amount $100.00, total $100.00. Dec 28, 2:20 PM."] and "Left: $380.50 before tax" in got["lines"], [question, since(before), got])

    page.ev("__reply.record = 'down'")
    page.ev("(() => { const d = job(1020).querySelector('.lo-record'); d.open = true; d.querySelector('[name=amount]').value = '50'; d.querySelector('[data-act=record]').click(); })()")
    page.press("q('#loAskYes')")
    page.idle()
    got = page.ev("(() => { const r = job(1020).querySelector(':scope > .lo-problem[role=alert]'); return r && [r.querySelector('span').textContent, r.querySelectorAll('button').length]; })()")
    check("money: a payment that may not have been recorded is said, with no button that records it again",
          got == ["it did not answer. Check the connection.", 0], got)
    page.ev("delete __reply.record")

    for width in (320, 390, 1280):
        page.size(width, 900, width < 500)
        open_money(page)
        page.ev("qa('details').forEach(d => d.open = true)")
        time.sleep(0.2)
        got, poor = page.ev(LAYOUT), page.ev(CONTRAST)
        check("money: at %d px nothing runs off the side, every button is tall enough to tap and every word reads" % width,
              got == {"over": 0, "out": [], "small": []} and poor == [], [got, poor])
    page.size(1280, 900)
    open_money(page)

    page.ev("delete __db.lettering_payments; __db.lettering_orders.forEach(r => delete r.price_cents); 1")
    page.press("q('#loRefresh')")
    page.idle()
    check("money: without the payment columns the jobs show with no money block", page.ev("!!job(1020) && !q('.lo-money')"))
    check("money: no error on the page", not page.errors(), page.errors())


def sec_opening(page):
    ident = lambda n: "00000000-0000-4000-8000-%012d" % n
    rows, payments = money_shop()

    def load(**preset):
        preset.setdefault("db", dict(shop(), lettering_orders=rows, lettering_payments=payments))
        page.open(OWNER, ready="!!job(1020) && /^Read /.test(q('#loStatus').textContent)", preset=preset)

    def mark():
        page.ev("qa('.lo-job').forEach(c => { c.__first = true; })")

    kept = lambda: page.ev("qa('.lo-job').filter(c => c.__first).map(c => Number(c.id.slice(5))).sort()")
    every = sorted(r["number"] for r in rows)
    asked = lambda: sorted(c[1]["order"] for c in page.calls("lettering-order") if c[1]["action"] == "check")
    typed = lambda n, value: page.ev("(() => { const i = job(%d).querySelector('[name=price]'); i.value = '%s'; "
                                     "i.dispatchEvent(new Event('input', {bubbles: true})); })()" % (n, value))
    price = lambda n: page.ev("job(%d).querySelector('[name=price]').value" % n)

    load(refunds={"pi_1021": 30353}, slow=900)
    mark()
    shown = page.ev("job(1021).textContent.includes('Refunded')")
    typed(1020, "481")
    typed(1021, "600")
    page.ev("job(1022).closest('details').open = true; job(1021).querySelector('.lo-move select').value = 'L3'")
    page.until("job(1021).textContent.includes('Refunded $303.53')", "show the refund")
    time.sleep(0.3)
    check("opening: the page shows before Stripe has answered, then the refund shows with nothing pressed",
          not shown and asked() == [ident(1021), ident(1023), ident(1024)], [shown, asked()])
    check("opening: only the job that changed is drawn again", kept() == [n for n in every if n != 1021], kept())
    check("opening: what was typed, picked and opened stays", price(1020) == "481" and price(1021) == "600"
          and page.ev("job(1021).querySelector('.lo-move select').value === 'L3' && job(1022).closest('details').open"), [price(1020), price(1021)])
    check("opening: the job has one card on the page", page.ev("qa('#loJob1021').length === 1"))

    before = len(page.calls())
    time.sleep(3.3)
    page.ev("window.dispatchEvent(new Event('focus'))")
    page.idle()
    got = [c[1]["action"] for c in page.calls()[before:]]
    check("opening: Stripe is asked once; coming back to the tab reads the board only", got == ["sync"], got)

    load(slow=500)
    mark()
    reads = lambda: page.ev("__reads.filter(r => r[0] === 'lettering_payments').length")
    first = reads()
    time.sleep(1.2)
    check("opening: when nothing changed the tables are read and no job is drawn again", len(asked()) == 3 and reads() == first + 1 and kept() == every,
          [asked(), first, reads(), kept()])

    load(reply={"check": "down"}, refunds={"pi_1021": 30353})
    mark()
    first = reads()
    time.sleep(0.8)
    check("opening: when Stripe does not answer the page stays as it is, with no error", len(asked()) == 3 and reads() == first and kept() == every
          and page.ev("q('#loTrouble').hidden && !q('.lo-job .lo-problem[role=alert]')") and not page.errors(), [asked(), kept(), page.errors()])

    page.open(OWNER)
    time.sleep(0.5)
    check("opening: a page with no card payments makes no extra call", [c[1]["action"] for c in page.calls()] == ["sync"], page.calls())

    many = [order(1100 + i, "Pat %d" % i, price_cents=10000, ship_cents=0, waiting=False, due_part=None, linked_at=None) for i in range(25)]
    page.open(OWNER, ready="!!job(1100)", preset={"db": dict(shop(), lettering_orders=many, lettering_payments=[payment(1100 + i) for i in range(25)])})
    time.sleep(0.5)
    check("opening: at most 20 orders are asked about", len(asked()) == 20, len(asked()))
    words = page.ev("q('.lo-how').textContent")
    check("opening: How this works says to come back to the page after a refund", "refund it in Stripe, then come back to this page." in words, words[:200])


def picture(page, selector, out):
    """Saves a picture of one part of the page."""
    box = page.ev("(() => { const e = %s; e.scrollIntoView({block: 'start'}); const r = e.getBoundingClientRect(); "
                  "return [r.left + scrollX, r.top + scrollY, r.width, r.height]; })()" % selector)
    data = page.br.ws.call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True,
                                                      "clip": {"x": box[0] - 8, "y": box[1] - 8, "width": box[2] + 16, "height": box[3] + 16, "scale": 1}})["data"]
    out.write_bytes(base64.b64decode(data))
    print("shot", out)


SECTIONS = {"access": sec_access, "account": sec_account, "jobs": sec_jobs, "actions": sec_actions, "vinyl": sec_vinyl, "money": sec_money, "opening": sec_opening, "reading": sec_reading, "layout": sec_layout}


def main():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Stand)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    page = Page("http://127.0.0.1:%d" % server.server_address[1])
    try:
        if "--shots" in sys.argv:
            shots(page, Path(sys.argv[sys.argv.index("--shots") + 1]))
            return 0
        for name, run in SECTIONS.items():
            print("=== %s ===" % name, flush=True)
            try:
                run(page)
            except Exception as error:     # a section that stops part way is a failure, and the others still run
                check("%s: the section ran to its end" % name, False, "%s: %s" % (type(error).__name__, str(error)[:400]))
    finally:
        page.br.close()
        server.shutdown()
    print("\n%d of %d checks passed" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    sys.exit(main())
