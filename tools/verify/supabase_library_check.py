"""The real hosted Supabase library, with only the network faked.

    python tools/verify/supabase_library_check.py              checks (exit 1 on any failure)
    python tools/verify/supabase_library_check.py --json FILE  also write every request the site made, to compare two trees

Runs the pages in headless Chrome/Edge (extensions off) against the fake project of supabase_fake.py: nothing is sent
anywhere. Covers the version that runs, sign-in state on every page that loads the library, Related Products, the History
list, save in place, the Trello call, Email Me with its analytics rows, sign in, and sign out with and without a reachable
server. On the same pages it reads the sign-in and account windows: every field has a name, every label points at one
field, no id repeats. At 390 and 1280 px it opens each of those windows, clicks each label and types into each field. In
the Materials Library it reads the name of every box of the saved items, deletes items with quotes and angle brackets in
their names, saves each typed markup three ways and reads it in an estimate row. Upgrade to Pro is in upgrade_check.py.
CHEMCALC_SITE points it at another tree (CHEMCALC_LIBRARY_VERSION sets the version expected there). DevTools port 9378.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, os, re, threading, time

import save_in_place_check as sip
from common import REPO, SITE
from supabase_fake import KEY, LIBRARY, USER, Run, captured, check, click, close_browser, hit, results

sip.PORT = 9378
VERSION = os.environ.get("CHEMCALC_LIBRARY_VERSION") or json.loads((REPO / "package.json").read_text(encoding="utf-8"))["dependencies"]["@supabase/supabase-js"]
PAGES = sorted(p.stem for p in SITE.glob("*.html") if re.search(r'<script src="/vendor/supabase-js[^"]*/supabase\.js">', p.read_text(encoding="utf-8", errors="replace")))
# Pages that use the library to call a function and have no sign-in or account window.
NO_ACCOUNT = {"lettering-pay"}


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


def scenario_sweep(base):
    run = Run(base)
    try:
        versions, bad, unnamed, labels, twice = set(), {}, {}, {}, {}
        for page in PAGES:
            run.go("/%s.html" % page, quiet=0.8)
            if page == "estimate":
                run.until("document.querySelector('#libTableBody input')")
            seen = run.ev(ACCOUNT_AUDIT)
            if seen["unnamed"] or (page not in NO_ACCOUNT and seen["fields"] < (28 if page == "estimate" else 9)):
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
            if who != USER["email"] or (page not in NO_ACCOUNT and not hit(rows, "GET", "/rest/v1/profiles")) or errs:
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
            run.go("/estimate.html")
            run.settled()
            for window, show, panel, least in ACCOUNT_WINDOWS:
                run.ev(show, True); run.settled()
                run.until("document.getElementById('%s').getClientRects().length" % panel)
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


TRICKY = ("Painter's tape", '3/4" tape', "Bolt <M6> & nut")
MARKUPS = (("0", 0, "$10.00"), ("25", 25, "$12.50"), ("", 40, "$14.00"), ("abc", 40, "$14.00"))   # typed, saved, price of a $10 item
markup_table = []


def scenario_library(base):
    def item(key, name, markup):
        return {"id": key, "name": name, "unit": "each", "cost": 10, "markup": markup, "source": "custom", "url": None}
    rows = [item("T%d" % i, name, 40) for i, name in enumerate(TRICKY)]
    rows += [item("%s%d" % (kind, i), "%s item %d" % (kind, i), 33) for kind in ("Edit", "Row") for i in range(len(MARKUPS))]
    run = Run(base, library=rows)

    def window():
        run.ev("""(async () => { await openAccountModal(); switchAcctTab(document.querySelector('#accountModal [data-panel="acctPanelLibrary"]')); return 1; })()""", True)
        run.settled()

    def put(selector, value):
        run.ev("(() => { const e = document.querySelector(%s); e.type = 'text'; e.value = %s; return 1; })()" % (json.dumps(selector), json.dumps(value)))

    def estimate_row(name=None):
        """Adds a materials row to the estimate and marks it zRow."""
        run.ev("""(() => { closeModal('accountModal'); document.querySelectorAll('#zRow').forEach(r => r.remove());
            addRow('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials');
            document.querySelector('#materialsBody tr:last-child').id = 'zRow'; return 1; })()""")

    def click_save(selector, method):
        run.ev("window.__net.length = 0; 1")
        clicked = click(run, selector)
        run.until("window.__net.some(r => r.path === '/rest/v1/custom_materials' && r.method === '%s')" % method)
        time.sleep(0.2)   # a second request would have been sent by now
        run.settled()
        sent = [r for r in run.ev("window.__net") if r["path"] == "/rest/v1/custom_materials" and r["method"] == method]
        return json.loads(sent[0]["body"]).get("markup") if clicked and len(sent) == 1 else "not saved"

    def in_estimate(name):
        """The item picked from a new row's suggestions: the row's markup and unit price."""
        estimate_row()
        return run.ev("""(name => { const input = document.querySelector('#zRow .item-name-input'); input.value = name; input.dispatchEvent(new Event('input'));
            const li = [...document.querySelectorAll('#zRow .lib-typeahead-item')].find(x => x.querySelector('.lib-ta-name').textContent === name);
            if (!li) return null; li.dispatchEvent(new MouseEvent('mousedown'));
            return [document.querySelector('#zRow .markup-row-input').value, document.querySelector('#zRow .retail-display').textContent]; })(%s)""" % json.dumps(name))

    try:
        run.go("/estimate.html")
        run.settled()
        window()
        names = run.ev("[...document.querySelectorAll('#libTableBody tr')].map(tr => [...tr.querySelectorAll('button')].map(b => b.getAttribute('aria-label')))")
        wanted = [["Save changes, " + r["name"], "Delete, " + r["name"]] for r in rows]
        check("library: the two row buttons are named with what they do and the item", names == wanted, names[:2])

        for row in rows[:len(TRICKY)]:
            del run.thrown[:]
            run.ev("window.__net.length = 0; window.__confirms.length = 0; window.__errs.length = 0; 1")
            clicked = click(run, 'tr[data-lib-id="%s"] .btn-lib-del' % row["id"])
            run.until("!document.querySelector('tr[data-lib-id=\"%s\"]') && window.__net.some(r => r.method === 'DELETE')" % row["id"])
            time.sleep(0.2)   # a second request would have been sent by now
            run.settled()
            question, sent = run.ev("window.__confirms"), hit(run.ev("window.__net"), "DELETE", "/rest/v1/custom_materials", "id=eq." + row["id"])
            gone = run.ev("!document.querySelector('tr[data-lib-id=\"%s\"]')" % row["id"])
            errs = run.errors()
            check("library: %s is deleted, after asking with its name as typed" % row["name"],
                  clicked and question == ['Delete "%s" from your library?' % row["name"]] and len(sent) == 1 and gone and not errs, {"asked": question, "sent": len(sent), "errors": errs[:2]})

        for i, (typed, saved, price) in enumerate(MARKUPS):
            window()
            put("#libNewName", "Added item %d" % i); put("#libNewCost", "10"); put("#libNewMarkup", typed)
            added = click_save('button[onclick="addLibraryItemFromForm()"]', "POST")
            put('tr[data-lib-id="Edit%d"] [data-field="markup"]' % i, typed)
            edited = click_save('tr[data-lib-id="Edit%d"] .btn-lib-save' % i, "PATCH")
            estimate_row()
            put("#zRow .item-name-input", "New from row %d" % i); put("#zRow .cost-input", "10"); put("#zRow .markup-row-input", typed)
            made = click_save("#zRow .btn-save-lib", "POST")
            estimate_row()
            put("#zRow .item-name-input", "Row item %d" % i); put("#zRow .cost-input", "10"); put("#zRow .markup-row-input", typed)
            updated = click_save("#zRow .btn-save-lib", "PATCH")
            for way, got, name in (("added from the form", added, "Added item %d" % i), ("edited in the table", edited, "Edit item %d" % i),
                                   ("saved from a new estimate row", made, "New from row %d" % i), ("saved over an item from an estimate row", updated, "Row item %d" % i)):
                used_as = in_estimate(name)
                markup_table.append({"typed": typed, "way": way, "saved": got, "in_estimate": used_as})
                check("library: markup typed %r, %s, is saved as %d and priced %s in an estimate" % (typed, way, saved, price),
                      got == saved and used_as == [str(saved), price], {"saved": got, "estimate": used_as})
        check("library: no errors", not run.errors(), run.errors()[:3])
    except Exception as e:
        check("library ran", False, e)
    finally:
        run.close()


def scenario_products_history_save_trello(base):
    run = Run(base)
    try:
        run.go("/mekpcalc.html")
        run.ev("(() => { const e = document.getElementById('resinVolume'); e.value = '1'; e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()")
        run.until("document.querySelectorAll('#affiliateLinksList a').length")
        rows = run.net("related products")
        check("Related Products: the materials table is read and links are listed", hit(rows, "GET", "/rest/v1/affiliate_materials") and run.ev("document.querySelectorAll('#affiliateLinksList a').length") > 0, run.errors())

        run.go("/history.html")
        run.until("document.body.innerText.includes('TE-20261007-1078')")
        rows = run.net("history")
        check("History: the estimates are read and listed", hit(rows, "GET", "/rest/v1/estimates") and run.ev("document.body.innerText.includes('TE-20261007-1078')"), run.errors())

        run.go("/estimate.html?draft=E1")
        run.until("document.getElementById('clientFirst').value === 'Ada' && document.querySelectorAll('.repair-card').length === 3")
        check("Estimate: a saved draft loads", run.ev("document.getElementById('clientFirst').value === 'Ada' && document.querySelectorAll('.repair-card').length === 3"), run.errors())
        run.settled()
        run.ev("window.__net.length = 0; document.getElementById('saveDraftBtn').click(); 1")
        run.until("window.__net.some(r => r.method === 'PATCH')")
        time.sleep(0.8)   # an insert would have been sent by now
        run.settled()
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
        run.settled()
        run.ev("window.__net.length = 0; document.getElementById('btnEmailResults').click(); 1")
        run.until("['send-results', 'calculator_events', 'mark_email_captured'].every(part => window.__net.some(r => r.path.endsWith(part)))")
        time.sleep(0.5)   # a second send would have started by now
        run.settled()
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
            run.ev("(async () => { await doLogout(); return 1; })()", True)
            run.until("localStorage.getItem(%s) === null" % json.dumps(KEY))
            rows = run.net("sign out, " + name)
            left = run.ev("localStorage.getItem(%s)" % json.dumps(KEY))
            check("Sign out when %s: this device is signed out" % name, hit(rows, "POST", "/auth/v1/logout") and left is None, {"token still stored": left is not None, "errors": run.errors()[:2]})
        finally:
            run.close()
    run = Run(base, signed_in=False)
    try:
        run.go("/about.html")
        who = run.ev("(async () => { const r = await _sb.auth.signInWithPassword({ email: 'tester@example.test', password: 'not-a-real-password' }); return r.error ? r.error.message : r.data.user.email; })()", True)
        run.until("localStorage.getItem(%s) !== null" % json.dumps(KEY))
        run.settled()
        rows = run.net("sign in")
        check("Sign in with a password: token request, then signed in", who == USER["email"] and hit(rows, "POST", "/auth/v1/token", "grant_type=password") and run.ev("localStorage.getItem(%s) !== null" % json.dumps(KEY)), who)
    finally:
        run.close()


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for f in (scenario_sweep, scenario_account_windows, scenario_library, scenario_products_history_save_trello, scenario_email, scenario_sign_in_out):
            try:
                f(base)
            except Exception as e:
                check(f.__name__ + " ran", False, e)
    finally:
        close_browser()
        srv.shutdown()
    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as fh:
            json.dump(dict({k: sorted(v) for k, v in captured.items()}, markup=markup_table), fh, indent=1)
    print("%d of %d checks passed" % (sum(results), len(results)))
    sys.exit(0 if results and all(results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
