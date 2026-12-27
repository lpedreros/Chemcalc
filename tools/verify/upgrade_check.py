"""The path to buying Pro, on the pages and libraries the site ships, with only the network faked.

    python tools/verify/upgrade_check.py              checks (exit 1 on any failure)
    python tools/verify/upgrade_check.py --json FILE  also write each case: its windows, plan, requests and what was sent

Runs the pages in headless Chrome/Edge (extensions off) against the fake project of supabase_fake.py; no checkout page is
opened. Covers Upgrade to Pro on the estimator: signed out, signed in from either window, from other pages, two clicks, a
failed answer and the Back button. It drives each page's upgrade button, a favorite star, the History button, the
?upgrade=monthly and ?upgrade=annual addresses and the confirmation link of a new account, signed out, Free and Pro, and
reads the address a sign-up asks to return to. The payment lines give the checkout's two refusals, a profile read and a
checkout request that never answer, and the return from a paid checkout. The guard lines drive the same buttons for an account that has Pro, one
whose profile cannot be read, one whose profile is slow to load, a Free one and a signed-out visitor, and open the
?upgrade= addresses for one whose profile cannot be read.
CHEMCALC_SITE points it at another tree. DevTools port 9383.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, threading, time

import save_in_place_check as sip
from supabase_fake import KEY, READY, SESSION, Run, check, click, close_browser, hit, results

sip.PORT = 9383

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
  return { windows: ['upgradeModal', 'accountModal', 'loginModal', 'helpModal'].filter(id => shown(document.getElementById(id))).map(id => id.replace('Modal', '')),
    line: shown(note) ? note.textContent : null, sub: shown(document.getElementById('subUpgradeBlock')),
    upgrade: plan('#upgradeModal .plan-toggle-btn.active'), account: plan('#accountModal .btn-plan-toggle.active'),
    price: (document.getElementById('selectedPlanPrice') || {}).textContent || null,
    buttons: buy.map(b => [b.textContent.trim(), b.disabled]), alerts: window.__alerts.slice(),
    sent: JSON.parse(localStorage.getItem('checkouts') || '[]') };
})()"""
PROOF = 0.6   # seconds of quiet before a case that says nothing happens is read
cases = []


class Kept(sip.Site):
    """Serves the same files without no-store, which lets the browser keep a page in memory."""
    def end_headers(self):
        http.server.SimpleHTTPRequestHandler.end_headers(self)


def state(run, until=None, quiet=0.0):
    """The upgrade windows. With until, they are read again until it holds; then, after the quiet seconds, once more."""
    if until:
        end = time.time() + 8
        while not until(run.ev(UPGRADE_STATE)) and time.time() < end:
            time.sleep(0.04)
    time.sleep(quiet)
    return run.ev(UPGRADE_STATE)


def windows(*names):
    return lambda s: s["windows"] == list(names)


def sent(count):
    return lambda s: len(s["sent"]) >= count


def offered(window, plan):
    """The offer is on screen: that window alone, on that plan, the account window on its Subscription tab."""
    return lambda s: s["windows"] == [window] and s["upgrade" if window == "upgrade" else "account"] == plan and (window == "upgrade" or s["sub"])


def sign_in(run, until=None):
    """Signs in by password in the sign-in window, opening it from the page first when it is shut. Returns the windows
    once until holds, or, with no until, after the quiet seconds."""
    before = run.ev("""(() => { if (!document.getElementById('loginModal').getClientRects().length) openModal('loginModal'); switchAuthTab('login');
        document.getElementById('loginEmail').value = 'tester@example.test'; document.getElementById('loginPassword').value = 'not-a-real-password'; return window.__authed; })()""")
    click(run, LOG_IN)
    run.until("window.__authed > %d && !document.querySelector('#authPanelLogin').getClientRects().length" % before)
    return state(run, until, 0.2 if until else PROOF)


def open_subscription(run):
    run.ev("(async () => { await openAccountModal(); return 1; })()", True)
    click(run, '#accountModal [data-panel="acctPanelSubscription"]')


def case(name, run, ok, seen):
    out = seen["sent"]
    cases.append({"case": name, "windows": seen["windows"], "upgrade": seen["upgrade"], "account": seen["account"], "requests": len(out),
                  "sent": [{k: r.get(k) for k in ("priceId", "successUrl", "cancelUrl")} for r in out]})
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
            s = state(run, windows("login"), PROOF)
            case("signed out, %s: Upgrade to Pro opens sign-in with the line" % plan, run, s["windows"] == ["login"] and s["line"] == LINE and not s["sent"], s)
            s = sign_in(run, windows("upgrade"))
            case("signed out, %s: after a password sign-in the upgrade window is back with that plan" % plan, run,
                 s["windows"] == ["upgrade"] and s["upgrade"] == s["account"] == plan and not s["sent"], s)
            click(run, BUY)
            s = state(run, sent(1), 0.2)
            case("signed out, %s: then one click asks for that plan" % plan, run, asked(s, ANNUAL if plan == "annual" else MONTHLY, here), s)
            run.go("/estimate.html", quiet=PROOF)
            s = state(run)
            case("signed out, %s: the upgrade window comes back only once" % plan, run, s["windows"] == [], s)
        return body

    def google(cancelled):
        def body(run):
            run.go("/estimate.html")
            click(run, TOOLBAR); click(run, YEAR_UP); click(run, BUY)
            run.ev("_sb.auth.signInWithOAuth = async o => { window.__oauth = o.options; return { data: {}, error: null }; }; 1")
            click(run, GOOGLE)
            run.until("window.__oauth")
            back = run.ev("window.__oauth ? window.__oauth.redirectTo : null") or here
            if not cancelled:
                run.ev("localStorage.setItem(%s, %s); 1" % (json.dumps(KEY), json.dumps(json.dumps(SESSION))))
            run.go(back[len(base):], quiet=PROOF if cancelled else 0)
            s = state(run, None if cancelled else windows("upgrade"))
            if cancelled:
                case("Google, left without signing in: nothing opens", run, s["windows"] == [] and not s["sent"], s)
                s = sign_in(run)
                case("Google, left without signing in: a later sign-in opens no upgrade window", run, s["windows"] == [], s)
                return
            case("signed out, Google: back with the upgrade window and the annual plan", run, s["windows"] == ["upgrade"] and s["upgrade"] == s["account"] == "annual", s)
            click(run, BUY)
            s = state(run, sent(1), 0.2)
            case("signed out, Google: then one click asks for the annual plan", run, asked(s, ANNUAL, here), s)
        return body

    def closing(run):
        run.go("/estimate.html")
        click(run, TOOLBAR); click(run, BUY)
        click(run, CLOSE)
        run.ev("openModal('loginModal'); 1")
        s = state(run, windows("login"), 0.2)
        case("closed with the X: the line is gone when the window is opened another way", run, s["windows"] == ["login"] and s["line"] is None, s)
        click(run, CLOSE)
        click(run, TOOLBAR); click(run, BUY)
        again = state(run, windows("login"))
        for kind in ("mousePressed", "mouseReleased"):
            run.br.ws.call("Input.dispatchMouseEvent", {"type": kind, "x": 6, "y": 450, "button": "left", "clickCount": 1})
        s = sign_in(run)
        case("closed by clicking outside: a later sign-in opens no upgrade window", run, again["line"] == LINE and s["windows"] == [] and not s["sent"], s)

    def pro(run):
        run.go("/estimate.html")
        click(run, TOOLBAR); click(run, BUY)
        opened = state(run, windows("login"))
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
        s = state(run, sent(1), 0.2)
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
        s = state(run, sent(1), 0.2)
        case("signed in, account window: one click, the annual plan", run, asked(s, ANNUAL, here), s)

    def two_clicks(run):
        run.go("/estimate.html")
        open_subscription(run)
        click(run, ACCT_BUY, times=2)
        run.ev("closeModal('accountModal'); openModal('upgradeModal'); 1")
        click(run, BUY, times=2)
        s = state(run, sent(1), PROOF)
        case("signed in, quick clicks on both buttons: one checkout", run, asked(s, MONTHLY, here), s)

    def failing(run):
        run.go("/estimate.html")
        open_subscription(run); click(run, ACCT_BUY)
        s = state(run, lambda s: s["alerts"] and s["buttons"] == free, 0.2)
        case("an error answer: one alert, both buttons work again with their own text", run, len(s["alerts"]) == 1 and s["buttons"] == free and len(s["sent"]) == 1, s)
        click(run, ACCT_BUY)
        s = state(run, lambda s: len(s["sent"]) == 2 and len(s["alerts"]) == 2)
        case("an error answer: a second try sends again", run, len(s["sent"]) == 2 and len(s["alerts"]) == 2, s)

    def back_button(run):
        away_and_back = "location.pathname === '/estimate.html' && window.__shown.filter(Boolean).length === %d"
        run.go("/estimate.html")
        open_subscription(run); click(run, ACCT_BUY)
        run.until("location.href.indexOf('fake-checkout') !== -1 && document.readyState === 'complete'")
        away = run.ev("location.href")
        run.ev("history.back(); 1")
        run.until(away_and_back % 1)
        from_memory = run.ev("window.__shown.indexOf(true) !== -1")
        s = state(run)
        case("Back from the checkout page, page kept in memory: both buttons work again", run,
             "fake-checkout" in away and from_memory and s["buttons"] == free and len(s["sent"]) == 1, s)
        click(run, ACCT_BUY)
        run.until("location.href.indexOf('fake-checkout') !== -1 && document.readyState === 'complete'")
        run.ev("history.back(); 1")
        run.until(away_and_back % 2)
        s = state(run)
        case("Back from the checkout page: a second checkout can be started", run,
             asked(s, MONTHLY, kept + "/estimate.html", count=2) and s["buttons"] == free, s)

    def elsewhere(path, plan):
        def body(run):
            run.go(path)
            open_subscription(run)
            if plan == "annual":
                click(run, YEAR_ACCT)
            click(run, ACCT_BUY)
            s = state(run, sent(1), 0.2)
            case("signed in on %s: one click, the %s plan, back to that address" % (path, plan), run,
                 s["account"] == plan and asked(s, ANNUAL if plan == "annual" else MONTHLY, base + path), s)
        return body

    def session_gone(run):
        run.go("/services.html")
        open_subscription(run)
        run.ev("(async () => { await _sb.auth.signOut({ scope: 'local' }); return 1; })()", True)
        run.until("!getUser()")
        click(run, ACCT_BUY)
        s = state(run, windows("login"), 0.4)
        case("session ended while the account window is open: sign-in with the line", run, s["windows"] == ["login"] and s["line"] == LINE and not s["sent"], s)
        s = sign_in(run, lambda s: s["windows"] == ["account"] and s["sub"])
        case("...and after signing in the account window is back on Subscription", run,
             s["windows"] == ["account"] and run.ev("document.getElementById('subUpgradeBlock').getClientRects().length > 0"), s)

    def welcome(run):
        greeted = lambda s: any("Welcome to ChemCalc Pro" in a for a in s["alerts"])
        run.go("/estimate.html?upgrade=success")
        s = state(run, greeted, 0.2)
        case("a paid return: the welcome shows and the address is cleared", run,
             greeted(s) and run.ev("location.search") == "" and not s["sent"], s)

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
        steps("welcome", welcome, profile=sip.PRO)
    finally:
        kept_server.shutdown()


HELP_PAGES = ("alexseal", "awlgrip", "clothcalc", "epifanespoly", "kits", "mekpcalc", "services", "training")
HELP_BUY, HISTORY_BUY = "#helpContentFree .btn-plan-pro", "#histProGate .history-gate-actions .mp-btn"
STAR = "#product-list-container li .star-toggle:not(.my-favorite)"
WHO = (("signed out", {"signed_in": False, "profile": sip.FREE}), ("signed in, Free", {"profile": sip.FREE}), ("signed in, Pro", {"profile": sip.PRO}))


def taken(run, s, name, window, plan, back):
    """The offer on screen is read, then its button is clicked and the request read."""
    case("%s: the %s window with the %s plan, nothing sent" % (name, window, plan), run, offered(window, plan)(s) and not s["sent"], s)
    click(run, BUY if window == "upgrade" else ACCT_BUY)
    s = state(run, sent(1), 0.2)
    case("%s: one click asks for that plan" % name, run, asked(s, ANNUAL if plan == "annual" else MONTHLY, back), s)


def used(run, who, name, back):
    """After an upgrade button or star on a page that has no upgrade window of its own."""
    if who == "signed in, Pro":
        s = state(run, quiet=PROOF)
        case("%s, %s: nothing opens" % (who, name), run, s["windows"] == [] and not s["sent"], s)
        return
    if who == "signed out":
        s = state(run, windows("login"), 0.2)
        case("%s, %s: sign-in with the upgrade line" % (who, name), run, s["windows"] == ["login"] and s["line"] == LINE and not s["sent"], s)
        s = sign_in(run, offered("account", "monthly"))
    else:
        s = state(run, offered("account", "monthly"))
    taken(run, s, "%s, %s" % (who, name), "account", "monthly", back)


def fresh(run, who):
    """Forgets what a case sent and held, and signs out again for a signed-out visitor."""
    run.ev("localStorage.removeItem('checkouts'); sessionStorage.clear(); %s1" % ("localStorage.removeItem(%s); " % json.dumps(KEY) if who == "signed out" else ""))


def scenario_upgrade_buttons(base):
    here = base + "/estimate.html"
    for who, cfg in WHO:
        run = Run(base, **cfg)
        try:
            for page in HELP_PAGES:
                run.go("/%s.html" % page)
                click(run, "#helpFloatBtn")
                # the Free section holds the button; a signed-out or Pro visitor is given another one
                run.ev("document.querySelectorAll('#helpModal .help-modal-section').forEach(s => s.classList.toggle('active', s.id === 'helpContentFree')); 1")
                click(run, HELP_BUY)
                used(run, who, "the Help button on %s" % page, "%s/%s.html" % (base, page))
                fresh(run, who)

            run.go("/history.html")
            run.ev("document.getElementById('histProGate').classList.remove('d-none'); 1")   # the page shows it to a Free account
            click(run, HISTORY_BUY)
            used(run, who, "the History button", base + "/history.html")
            fresh(run, who)

            run.go("/kits.html")
            click(run, "#product-list-container .collapsible")
            run.settled()
            run.ev("window.__net.length = 0; 1")
            click(run, STAR)
            used(run, who, "a star on kits", base + "/kits.html")
            if who == "signed in, Pro":
                marked = run.until("document.querySelector(%s) === null || document.querySelector(%s).classList.contains('user-favorite')" % (json.dumps(STAR), json.dumps(STAR)))
                saved = hit(run.ev("window.__net"), "POST", "/rest/v1/user_favorites")
                check("upgrade, signed in, Pro: a star marks the item and saves it", len(saved) == 1 and marked and run.ev("document.querySelector(%s).classList.contains('user-favorite')" % json.dumps(STAR)), saved)
            fresh(run, who)

            for plan in ("monthly", "annual"):
                name = "%s, the ?upgrade=%s address" % (who, plan)
                pro = who == "signed in, Pro"
                run.go("/estimate.html?upgrade=%s" % plan)
                s = state(run, None if pro else windows("upgrade"), PROOF if pro else 0)
                clean = run.ev("location.href") == here
                if pro:
                    case(name + ": nothing opens, the address is clean", run, s["windows"] == [] and clean and not s["sent"], s)
                elif who == "signed out":
                    case(name + ": the upgrade window with that plan, the address is clean", run, s["windows"] == ["upgrade"] and s["upgrade"] == plan and clean and not s["sent"], s)
                    click(run, BUY)
                    s = state(run, windows("login"), 0.2)
                    case(name + ": its button opens sign-in with the line", run, s["windows"] == ["login"] and s["line"] == LINE and not s["sent"], s)
                    taken(run, sign_in(run, windows("upgrade")), name + ", after signing in", "upgrade", plan, here)
                else:
                    case(name + ": the address is clean", run, clean, s)
                    taken(run, s, name, "upgrade", plan, here)
                run.go("/estimate.html", quiet=PROOF)
                s = state(run)
                case(name + ": it opens once", run, s["windows"] == [], s)
                fresh(run, who)

            if who == "signed in, Free":
                run.go("/estimate.html?upgrade=cancelled", quiet=PROOF)
                s = state(run)
                case("a cancelled return: nothing opens, the address is clean", run, s["windows"] == [] and run.ev("location.href") == here and not s["sent"], s)
        except Exception as e:
            check("upgrade buttons, %s ran" % who, False, e)
        finally:
            run.close()


def scenario_new_accounts(base):
    run = Run(base, signed_in=False, profile=sip.FREE)

    def sign_up():
        click(run, "#tabSignup")
        run.ev("""(() => { document.getElementById('signupName').value = 'New Person'; document.getElementById('signupEmail').value = 'new@example.test';
            document.getElementById('signupPassword').value = 'not-a-real-password'; return 1; })()""")
        click(run, "#authPanelSignup .btn-modal-primary")
        run.until("localStorage.getItem('signups')")
        time.sleep(0.2)   # a second request would have been sent by now
        out = run.ev("JSON.parse(localStorage.getItem('signups') || '[]')")
        run.ev("localStorage.removeItem('signups'); sessionStorage.clear(); 1")
        return out

    def asks_for(name, address):
        out = sign_up()
        cases.append({"case": "new account, " + name, "sign_up": out})
        check("new account, %s: the confirmation link %s" % (name, "returns to " + address.replace(base, "") if address else "is the usual one"),
              out == [{"redirect": address, "name": "New Person"}] and not run.errors(), out)

    try:
        run.go("/estimate.html")
        click(run, TOOLBAR); click(run, YEAR_UP); click(run, BUY)
        asks_for("from the estimator's upgrade window", base + "/estimate.html?upgrade=annual")
        run.go("/estimate.html")
        click(run, "#loginBtn")
        asks_for("from the estimator's Log In", None)
        run.go("/estimate.html")
        click(run, TOOLBAR); click(run, BUY); click(run, CLOSE); click(run, "#loginBtn")
        asks_for("after closing the upgrade's sign-in window", None)
        run.go("/services.html")
        run.ev("startUpgrade(); 1")
        run.until("document.getElementById('loginModal').getClientRects().length")
        asks_for("from an upgrade button on services", base + "/estimate.html?upgrade=monthly")
        run.go("/about.html")
        run.ev("openModal('loginModal'); 1")
        asks_for("from Log In on about", None)
    except Exception as e:
        check("new accounts ran", False, e)
    finally:
        run.close()


def scenario_confirmation_link(base):
    """A new account's confirmation link: the sign-in details arrive in the address beside the upgrade plan."""
    details = "#access_token=%s&expires_at=4102444800&expires_in=3600&refresh_token=test-refresh&token_type=bearer&type=signup" % SESSION["access_token"]
    for who, profile in (("Free", sip.FREE), ("Pro", sip.PRO)):
        run = Run(base, signed_in=False, profile=profile)
        try:
            run.go("/estimate.html?upgrade=annual" + details)
            s = state(run, None if who == "Pro" else windows("upgrade"), PROOF if who == "Pro" else 0)
            signed = run.ev("localStorage.getItem(%s) !== null" % json.dumps(KEY)) and run.ev("location.href") == base + "/estimate.html"
            if who == "Pro":
                case("confirmation link, Pro: signed in, clean address, nothing opens", run, signed and s["windows"] == [] and not s["sent"], s)
            else:
                case("confirmation link, Free: signed in, clean address", run, signed, s)
                taken(run, s, "confirmation link, Free", "upgrade", "annual", base + "/estimate.html")
        except Exception as e:
            check("confirmation link, %s ran" % who, False, e)
        finally:
            run.close()


class Slow(sip.Site):
    """Answers main.js late, so the sign-in state is known before the page has finished loading."""
    def do_GET(self):
        if self.path.split("?")[0] == "/main.js":
            time.sleep(1.5)
        super().do_GET()


def scenario_slow_page(base):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Slow)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    run = Run("http://127.0.0.1:%d" % server.server_address[1], profile=sip.FREE)
    try:
        run.go("/about.html")
        run.ev("sessionStorage.setItem('chemcalc_upgrade_plan', 'annual'); 1")   # what a sign-in that leaves the page holds
        run.go("/services.html")
        s = state(run, offered("account", "annual"))
        case("back from a sign-in on a page still loading: the account window opens with the plan", run, offered("account", "annual")(s), s)
    finally:
        run.close()
        server.shutdown()


UNREAD = "We couldn't load your account. Please reload the page and try again."
SLOW_MS = 2500   # how long a slow profile takes to arrive
# The visitor is signed in and the windows are there; the profile is not necessarily read.
SIGNED_IN = "document.readyState === 'complete' && !!getUser() && !!document.getElementById('accountModal')"


def page_button(run):
    """A page's Upgrade to Pro button, which calls startUpgrade()."""
    click(run, "#helpFloatBtn")
    run.ev("document.querySelectorAll('#helpModal .help-modal-section').forEach(s => s.classList.toggle('active', s.id === 'helpContentFree')); 1")
    click(run, HELP_BUY)


def estimator_checkout(run, by_button=True):
    """The estimator's upgrade window, from its own button or, where the page hides that, by script; then its checkout button."""
    if by_button:
        click(run, TOOLBAR)
    else:
        run.ev("openModal('upgradeModal'); 1")
    click(run, BUY)


def account_checkout(run):
    open_subscription(run)
    click(run, ACCT_BUY)


def scenario_guard(base):
    def line(name, run, s, shown, said, requests, before=True):
        """What is open, what was said and how many checkouts were asked for."""
        seen = {"windows": s["windows"], "alerts": s["alerts"], "requests": len(s["sent"])}
        cases.append(dict({"case": "guard, " + name}, **seen))
        errs = run.errors()
        ok = before and seen == {"windows": shown, "alerts": said, "requests": requests} and not errs
        check("guard, " + name, ok, dict(seen, errors=errs[:2], before=before))

    def steps(name, body, page="/estimate.html", **cfg):
        cfg.setdefault("profile", sip.FREE)
        run = Run(base, **cfg)
        try:
            run.go(page, ready=SIGNED_IN if cfg.get("profileMs") and cfg.get("signed_in", True) else READY)
            body(run, name)
        except Exception as e:
            check("guard, %s ran" % name, False, e)
        finally:
            run.close()

    def offer(press, shown, requests):
        """An account that is offered Pro: nothing is said."""
        def body(run, name):
            press(run)
            s = state(run, sent(requests) if requests else windows(*shown), 0.2)
            line(name, run, s, shown, [], requests)
        return body

    def closed(press, said, turned_pro=False):
        """No offer is left on screen and nothing is sent."""
        def body(run, name):
            if turned_pro:
                run.ev("window.__profile = %s; 1" % json.dumps(sip.PRO))
            press(run)
            s = state(run, (lambda s: s["alerts"] and not s["windows"]) if said else windows(), PROOF)
            line(name, run, s, [], said, 0)
        return body

    def slow(press, shown, requests):
        """Pressed before the profile arrives: nothing is said or sent until it has."""
        def body(run, name):
            press(run)
            early = state(run, quiet=0.5)
            waiting = not early["alerts"] and not early["sent"] and "login" not in early["windows"]
            time.sleep(SLOW_MS / 1000)
            s = state(run, sent(requests) if requests else windows(*shown), PROOF)
            line(name, run, s, shown, [], requests, before=waiting)
        return body

    def from_address(run, name):
        """The ?upgrade= addresses, opened directly and by a sign-in that left the page, which holds the plan."""
        each = True
        for plan, held in (("monthly", False), ("annual", False), ("annual", True)):
            if held:
                run.ev("sessionStorage.setItem('chemcalc_upgrade_plan', 'annual'); 1")
            run.go("/estimate.html?upgrade=" + plan)
            s = state(run, lambda s: s["alerts"], PROOF)
            each = each and s["alerts"] == [UNREAD] and s["windows"] == [] and not s["sent"] and run.ev("location.href") == base + "/estimate.html"
        line(name, run, s, [], [UNREAD], 0, before=each)

    def after_sign_in(shown, said):
        """Upgrade to Pro while signed out, then a password sign-in."""
        def body(run, name):
            estimator_checkout(run)
            s = sign_in(run, (lambda s: s["alerts"]) if said else windows(*shown))
            line(name, run, s, shown, said, 0)
        return body

    services = "/services.html"
    pro_estimator = lambda run: estimator_checkout(run, by_button=False)
    steps("Free, a page's upgrade button: the account window, nothing said or sent", offer(page_button, ["account"], 0), services)
    steps("Free, the estimator's checkout button: one request, nothing said", offer(estimator_checkout, ["upgrade"], 1))
    steps("Free, the account window's checkout button: one request, nothing said", offer(account_checkout, ["account"], 1))
    steps("signed out, a page's upgrade button: the sign-in window, nothing sent", offer(page_button, ["login"], 0), services, signed_in=False)
    steps("signed out, the estimator's checkout button: the sign-in window, nothing sent", offer(estimator_checkout, ["login"], 0), signed_in=False)

    steps("Pro, a page's upgrade button: nothing opens", closed(page_button, []), services, profile=sip.PRO)
    steps("Pro, the estimator's checkout button: its window closes, nothing sent", closed(pro_estimator, []), profile=sip.PRO)
    steps("Pro since the page loaded, the estimator's checkout button: its window closes, nothing sent", closed(estimator_checkout, [], turned_pro=True))
    steps("Pro since the page loaded, the account window's checkout button: the window closes, nothing sent", closed(account_checkout, [], turned_pro=True))

    steps("profile not readable, a page's upgrade button: the message and no offer", closed(page_button, [UNREAD]), services, profileFails=True)
    steps("profile not readable, the estimator's checkout button: the message, its window closes, nothing sent", closed(estimator_checkout, [UNREAD]), profileFails=True)
    steps("profile not readable, the account window's checkout button: the message, the window closes, nothing sent", closed(account_checkout, [UNREAD]), services, profileFails=True)
    steps("profile not readable, signing in after Upgrade to Pro: the message and no offer", after_sign_in([], [UNREAD]), signed_in=False, profileFails=True)
    steps("profile not readable, the ?upgrade= addresses: the message once, no offer, the address clean", from_address, profileFails=True)

    steps("profile slow to load, Free, a page's upgrade button: waits, then the account window, nothing said", slow(page_button, ["account"], 0), services, profileMs=SLOW_MS)
    steps("profile slow to load, Free, the estimator's checkout button: waits, then one request, nothing said", slow(estimator_checkout, ["upgrade"], 1), profileMs=SLOW_MS)
    steps("profile slow to load, Pro, the estimator's checkout button: waits, then its window closes, nothing sent", slow(estimator_checkout, [], 0), profile=sip.PRO, profileMs=SLOW_MS)
    steps("profile slow to load, Free, signing in after Upgrade to Pro: waits, then the offer, nothing said", after_sign_in(["upgrade"], []), signed_in=False, profileMs=SLOW_MS)


ALREADY = "This account already has Pro. Please reload the page."
SUBSCRIBED = ("This account already has a subscription. Your billing page opens next. "
              "If a payment failed, update your card there and Pro comes back.")
NO_CHECKOUT = "Could not start checkout. Please try again or contact support."
WELCOMED = "Welcome to ChemCalc Pro! Your account has been upgraded."
PENDING = "Thank you. Your payment is still being confirmed. Please reload this page in a few minutes."
PAID = "/estimate.html?upgrade=success"
# The tier the estimator shows: the body class, the toolbar's Upgrade button and the tier label.
SHOWN_TIER = """[document.body.classList.contains('pro-user'), document.querySelector('.btn-tier-upgrade').getClientRects().length > 0,
    document.getElementById('tierLabel').textContent.includes('Pro \\u2014')]"""
READS = "window.__net.filter(r => r.method === 'GET' && r.path === '/rest/v1/profiles').length"


def scenario_payment(base):
    """What the page does with the checkout's answers, with no answer, and back from a paid checkout."""
    runs = []

    def start(path="/estimate.html", **cfg):
        cfg.setdefault("profile", sip.FREE)
        run = Run(base, **cfg)
        runs.append(run)
        run.go(path)
        return run

    def line(name, body):
        try:
            ok, seen = body()
            errs = [e for r in runs for e in r.errors()]
            check("payment, " + name, ok and not errs, dict(seen, errors=errs[:2]) if errs else seen)
        except Exception as e:
            check("payment, %s ran" % name, False, e)

    def refused(code):
        run = start(checkoutAnswer=[409, {"error": "no", "code": code}])
        estimator_checkout(run)
        s = state(run, lambda s: s["alerts"], PROOF)
        return run, s

    def already_pro():
        run, s = refused("already_pro")
        return s["alerts"] == [ALREADY] and s["windows"] == [] and run.ev("window.__left") == [], {"alerts": s["alerts"], "windows": s["windows"]}

    def has_subscription():
        run, s = refused("has_subscription")
        left = run.ev("window.__left")
        buttons = run.ev("[document.getElementById('manageSubBtn'), document.querySelector('#subManageBlock button')].map(b => b.getAttribute('onclick'))")
        ok = (s["alerts"] == [SUBSCRIBED] and len(left) == 1 and left[0][1] == 1 and left[0][0].startswith("https://billing.stripe.com/")
              and all("'%s'" % left[0][0] in b for b in buttons))
        return ok, {"alerts": s["alerts"], "left": left}

    def welcome_waits():
        run = start(PAID)
        before = run.ev(READS)
        time.sleep(5)
        early, reads = run.ev("window.__alerts.slice()"), run.ev(READS) - before
        free = run.ev(SHOWN_TIER)
        run.ev("window.__profile = %s; 1" % json.dumps(sip.PRO))
        run.until("window.__alerts.length", 6)
        said, shown = run.ev("window.__alerts.slice()"), run.ev(SHOWN_TIER)
        return (early == [] and 2 <= reads <= 4 and free == [False, True, False] and said == [WELCOMED] and shown == [True, False, True],
                {"early": early, "reads in 5s": reads, "said": said, "shown": [free, shown]})

    def signed_out():
        run = start(PAID, signed_in=False)
        time.sleep(5)
        said = run.ev("window.__alerts.slice()")
        return said == [] and run.ev("location.search") == "", {"said": said}

    def reading():
        """Three returns side by side, watched from 3 seconds in, once the page's own loads are over."""
        late, quiet, broken = start(PAID), start(PAID), start(PAID)
        time.sleep(3)
        # late: the next read never answers, the one after it says Free 7 seconds later, and by then the account has Pro
        late.ev("window.__late = [{ms: null}, {ms: 7000, then: %s}]; 1" % json.dumps(sip.PRO))
        quiet.ev("window.__copy = getProfile(); 1")
        quiet_mark, broken_mark = quiet.ev("window.__net.length"), broken.ev("window.__net.length")
        broken.ev("window.__failLoads = true; window.__profile = %s; 1" % json.dumps(sip.PRO))
        since = "window.__net.slice(%d).filter(r => r.method === 'GET' && r.path === '/rest/v1/profiles').map(r => decodeURIComponent(r.query))"
        broken.until("window.__alerts.length", 6)
        broke = broken.ev("window.__alerts.slice()")
        time.sleep(3)
        loads = [q for q in broken.ev(since % broken_mark) if not q.startswith("?select=tier,subscription_status&")]
        asked, kept = quiet.ev(since % quiet_mark), quiet.ev("getProfile() === window.__copy")
        late.until("window.__lateDone", 14)
        time.sleep(0.5)
        said, pro = late.ev("window.__alerts.slice()"), late.ev("isPro()")
        redrawn = late.ev("applyAuthUI(); " + SHOWN_TIER)
        line("back from a paid checkout, a read with no answer and a late old Free: the welcome, and the page still shows Pro",
             lambda: (said == [WELCOMED] and pro is True and redrawn == [True, False, True], {"said": said, "isPro": pro, "redrawn": redrawn}))
        line("back from a paid checkout, while it waits: only the plan is read, and the page's copy is left alone",
             lambda: (len(asked) >= 2 and all(q.startswith("?select=tier,subscription_status&") for q in asked) and kept is True,
                      {"reads": [q[:40] for q in asked[:3]], "kept": kept}))
        line("back from a paid checkout, the profile load fails after a Pro read: one load, then still being confirmed, no welcome",
             lambda: (broke == [PENDING] and len(loads) == 1, {"said": broke, "loads": len(loads)}))

    def waiting():
        """Three waits side by side: a profile read and a checkout request that never answer, and a Pro that never arrives."""
        read = start()
        click(read, TOOLBAR)
        read.ev("window.__hang = true; 1")
        click(read, BUY)
        read_at = time.time()
        quiet = start(checkoutMs=600000)
        estimator_checkout(quiet)
        quiet_at = time.time()
        never = start(PAID)
        never_at = time.time()
        after = lambda began, seconds: time.sleep(max(0, began + seconds - time.time()))
        after(read_at, 6.5)
        early_read = len(state(read)["sent"])
        after(read_at, 10.5)
        late_read = state(read)
        after(quiet_at, 18)
        early_quiet = state(quiet)
        after(quiet_at, 23)
        late_quiet = state(quiet)
        after(never_at, 27)
        early_never = never.ev("window.__alerts.slice()")
        after(never_at, 34)
        late_never, reads = never.ev("window.__alerts.slice()"), never.ev(READS)
        line("a checkout click whose profile read does not answer: after 8 seconds the page's copy is used, one request",
             lambda: (early_read == 0 and len(late_read["sent"]) == 1 and not late_read["alerts"], {"at 6.5s": early_read, "at 10.5s": len(late_read["sent"])}))
        free_buttons = [["Upgrade to Pro", False], ["Upgrade to Pro", False]]
        line("a checkout request with no answer: after 20 seconds the message, and the buttons come back",
             lambda: (early_quiet["alerts"] == [] and early_quiet["buttons"] != free_buttons and late_quiet["alerts"] == [NO_CHECKOUT]
                      and late_quiet["buttons"] == free_buttons, {"at 18s": early_quiet["alerts"], "at 23s": [late_quiet["alerts"], late_quiet["buttons"]]}))
        line("back from a paid checkout, Pro never arrives: after 30 seconds it says the payment is still being confirmed",
             lambda: (early_never == [] and late_never == [PENDING] and 13 <= reads <= 19, {"at 27s": early_never, "at 34s": late_never, "reads": reads}))

    try:
        line("the checkout answers already_pro: the windows close, then the message", already_pro)
        line("the checkout answers has_subscription: the message, then the billing page of Manage Subscription", has_subscription)
        line("back from a paid checkout: the welcome waits for Pro, then the page shows Pro", welcome_waits)
        line("back from a paid checkout, signed out: no message", signed_out)
        try:
            reading()
        except Exception as e:
            check("payment, the returns ran", False, e)
        try:
            waiting()
        except Exception as e:
            check("payment, the waits ran", False, e)
    finally:
        for run in runs:
            run.close()


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for f in (scenario_upgrade, scenario_upgrade_buttons, scenario_new_accounts, scenario_confirmation_link, scenario_slow_page, scenario_guard, scenario_payment):
            try:
                f(base)
            except Exception as e:
                check(f.__name__ + " ran", False, e)
    finally:
        close_browser()
        srv.shutdown()
    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as fh:
            json.dump({"upgrade cases": cases}, fh, indent=1)
    print("%d of %d checks passed" % (sum(results), len(results)))
    sys.exit(0 if results and all(results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
