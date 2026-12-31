"""Every page with each outside code host blocked in turn, and with all of them allowed.

    python tools/verify/outside_host_check.py             the table and the checks (exit 1 on any failure)
    python tools/verify/outside_host_check.py --json FILE  also write every result to FILE

Loads all pages in headless Chrome/Edge (Supabase and analytics hosts always blocked, nothing is sent anywhere) while
blocking cdn.jsdelivr.net, code.jquery.com, stackpath.bootstrapcdn.com or cdnjs.cloudflare.com. It fails if a script of
ours throws, or if something that is not the blocked library's own job stops working: the Supabase client, the Help and
Log In dialogs, calculator results, Related Products, the QR code on print, the estimator's startup, Add Task and draft
links, and the History list. Not probed (the libraries' own jobs): styling (Bootstrap CSS), the Donate
dialog (Bootstrap and jQuery), and drag-to-reorder (SortableJS). An error a library throws when
the library it needs is blocked is listed, not failed. CHEMCALC_SITE points it at another tree.
The browser runs with its extensions off. The five modes load the pages at the same time, each in a browser of its own.
DevTools port 9376, then the next free ones.
"""
import sys
sys.dont_write_bytecode = True
import concurrent.futures, http.server, json, sys, threading, time

import save_in_place_check as sip
from batch_1212_check import BLOCK, B8_DATA
from common import SITE

sip.PORT = 9376
HOSTS = ("cdn.jsdelivr.net", "code.jquery.com", "stackpath.bootstrapcdn.com", "cdnjs.cloudflare.com")
CALCS = ("awlgrip", "alexseal", "clothcalc", "epifanespoly", "mekpcalc")
PAGES = sorted(p.stem for p in SITE.glob("*.html") if '<meta' in p.read_text(encoding="utf-8", errors="replace")[:600])
FILL = {"mekpcalc": [("resinVolume", "1")], "clothcalc": [("length", "100"), ("width", "50"), ("material-type-1", "csm_0.75"), ("surface", "cured")], "awlgrip": [("inputValue", "1")], "alexseal": [("inputValue", "1")], "epifanespoly": [("totalVolume", "1")]}
RESULT = {"mekpcalc": "#mekpRecommended, .mp-results-panel", "clothcalc": "#resin-volume, .cloth-result-hero", "awlgrip": "#resultBase, .mp-results-panel", "alexseal": ".mp-results-panel", "epifanespoly": ".mp-results-panel"}

SHOWN = "(id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0; })"


def probes(br, page):
    """{probe name: True/False} for the things that must survive a blocked host."""
    out = {"Supabase client": br.ev("typeof _sb !== 'undefined' && !!_sb && typeof _sb.from === 'function'")}
    if page in CALCS:
        for i, v in FILL[page]:
            br.ev("(() => { const e = document.getElementById(%s); e.value = %s; e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()" % (json.dumps(i), json.dumps(v)))
        time.sleep(0.4)
        br.ev("(() => { const d = %s; Object.keys(d).forEach(k => { affiliateLinksData[k] = { id: k, name: 'Link ' + k, url: 'https://example.invalid/' + k, tags: d[k], grit: null }; }); window.dispatchEvent(new CustomEvent('affiliateLinksReady', { detail: {} })); window.print = () => {}; return 1; })()" % json.dumps(B8_DATA))
        time.sleep(0.4)
        out["calculator result"] = br.ev("[...document.querySelectorAll('.mp-results-panel .mp-compare-value, .mp-results-panel .cloth-result-hero')].some(e => e.getClientRects().length && /\\d/.test(e.textContent))")
        out["Related Products"] = br.ev("!!document.querySelector('#affiliateLinksList a') && " + SHOWN + "('affiliateLinksContainer')")
        br.ev("(() => { const b = document.getElementById('printButton'); if (b) b.click(); return 1; })()"); time.sleep(0.9)
        out["QR code on print"] = br.ev("!!document.querySelector('#printQrCode img, #printQrCode canvas')")
    if br.ev("!!document.getElementById('helpFloatBtn') && !!document.getElementById('helpModal')"):
        br.ev("document.getElementById('helpFloatBtn').click(); 1"); time.sleep(0.2)
        out["Help dialog"] = br.ev(SHOWN + "('helpModal')")
        br.ev("document.getElementById('helpModal').style.display = 'none'; 1")
    if br.ev("!!document.getElementById('loginModal') && typeof openModal === 'function'"):
        br.ev("openModal('loginModal'); 1"); time.sleep(0.2)
        out["Log In dialog"] = br.ev(SHOWN + "('loginModal')")
        br.ev("document.getElementById('loginModal').style.display = 'none'; 1")
    if page == "estimate":
        out["estimator startup"] = br.ev("typeof authInitDone !== 'undefined' && authInitDone === true && !!document.getElementById('estimateNumber').value && !!document.querySelector('.est-rail').style.getPropertyValue('--est-rail-fit')")
        out["Add Task"] = br.ev("(() => { const n = document.querySelectorAll('.repair-card').length; try { addRepairTask(); } catch (e) { return false; } return document.querySelectorAll('.repair-card').length === n + 1; })()")
    return out


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    ROWS = [{"id": "E1", "estimate_number": "TE-20261007-1078", "estimate_name": "", "customer_first": "Ada", "customer_last": "Lovelace", "boat_make": "Robalo", "boat_model": "R246",
             "grand_total": 3070, "created_at": "2026-10-07T12:00:00Z", "status": "draft"}]
    cfg = {"user": sip.USER, "profile": sip.PRO, "rows": ROWS, "data": {"E1": sip.saved()}, "dup": None}
    result = {}

    def load(mode):
        br = sip.Browser(width=1280, height=900)
        thrown = []
        read = br.ws._msg

        def spy(read=read, thrown=thrown):
            m = read()
            if m.get("method") == "Runtime.exceptionThrown":
                d = m["params"]["exceptionDetails"]; frames = (d.get("stackTrace") or {}).get("callFrames") or [{}]
                thrown.append(((d.get("url") or frames[0].get("url") or ""), ((d.get("exception") or {}).get("description") or d.get("text") or "").split("\n")[0][:110]))
            return m
        br.ws._msg = spy
        found = {}
        try:
            br.ws.call("Network.enable"); br.ws.call("Network.setCacheDisabled", {"cacheDisabled": True})
            br.ws.call("Network.setBlockedURLs", {"urls": BLOCK + ([] if mode == "all allowed" else ["*%s*" % mode])})
            for page in PAGES:
                del thrown[:]
                br.ws.call("Page.navigate", {"url": "%s/%s.html" % (base, page)}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.6)
                ok = probes(br, page)
                time.sleep(0.2); br.ev("1")   # wait for queued exception events to arrive
                found[page] = {"probes": ok, "errors": list(thrown)}
            # the signed-in paths, against the fake Supabase client
            for label, path, probe in (("draft link", "/estimate.html?draft=E1", "document.querySelectorAll('.repair-card').length === 3 && document.getElementById('clientFirst').value === 'Ada'"),
                                       ("History list", "/history.html", "document.body.innerText.includes('TE-20261007-1078')")):
                del thrown[:]
                br.open(base + path, sip.FAKE % json.dumps(cfg)); time.sleep(1.0)
                good = br.ev(probe); br.ev("1")
                page = path.split(".")[0].strip("/")
                found[page]["probes"][label] = good
                found[page]["errors"] += list(thrown)
        finally:
            br.close()
        return mode, found

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            for mode, found in pool.map(load, ("all allowed",) + HOSTS):
                for page, value in found.items():
                    result[mode, page] = value
    finally:
        srv.shutdown()

    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as f:
            json.dump([dict(mode=m, page=p, **v) for (m, p), v in result.items()], f, indent=1)
    passed = 0
    modes = ("all allowed",) + HOSTS
    for mode in modes:
        ours, theirs, broken = {}, {}, {}
        for page in PAGES:
            r = result[mode, page]
            for url, text in r["errors"]:
                (ours if mode == "all allowed" or not url or url.startswith(base) else theirs).setdefault(text, set()).add(page)
            for name, good in r["probes"].items():
                if not good: broken.setdefault(name, set()).add(page)
        ok = not ours and not broken
        passed += ok
        label = "all hosts allowed" if mode == "all allowed" else mode + " blocked"
        print("%s  %s: %d pages" % ("PASS" if ok else "FAIL", label, len(PAGES)))
        for title, group in (("our script threw", ours), ("broken", broken), ("thrown inside a library (listed only)", theirs)):
            for k, pages in sorted(group.items()):
                print("        %s: %s [%s]" % (title, k, "%d pages" % len(pages) if len(pages) > 4 else ", ".join(sorted(pages))))
    print("%d of %d checks passed" % (passed, len(modes)))
    sys.exit(0 if passed == len(modes) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
