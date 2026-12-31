"""Checks the Related Products links on the five calculators while the product list is loading, loaded and unavailable.

    python tools/verify/affiliate_links_check.py [--dump FILE]

Runs the real pages in headless Chrome/Edge on a fake Supabase client (nothing is sent) with a made-up product list,
answered at once, answered after 3 seconds, and answered with an error. On each page every product, method and unit
control is walked and the list is read after each step: section headings, names, addresses and order. Fails if a
"not found" warning is logged while the list is empty, if a late list ends with different links from a prompt one, if
a page never shows a link, or if a link shows when the list is unavailable. --dump writes every reading to FILE, so two
trees can be compared. CHEMCALC_SITE points it at another tree. DevTools port 9382.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, re, sys, threading, time

import save_in_place_check as sip
from batch_1212_check import B8_DATA
from contrast_check import CONTROLS
from common import SITE

sip.PORT = 9382
CALCS = ("awlgrip", "alexseal", "clothcalc", "epifanespoly", "mekpcalc")
MODES = ("prompt", "late", "unavailable")
# left out of the made-up list, as products the site names that have no entry
ABSENT = ("alexseal_442_reducer", "alexseal_161_converter")
GUESS = (("respirator", "ppe"), ("tyvek", "ppe"), ("tape", "masking"), ("masking", "masking"), ("mixing", "mixing"), ("cups", "mixing"),
         ("roller", "roll"), ("brush", "brush"), ("spray", "spray"), ("fairing", "filling-and-fairing"), ("polish", "buff-and-polish"))


def rows():
    keys = set(B8_DATA)
    for path in SITE.glob("*.js"):
        keys |= set(re.findall(r"""['"]([a-z0-9]+(?:_[a-z0-9]+)+)['"]""", path.read_text(encoding="utf-8", errors="replace")))
    out = []
    for i, key in enumerate(sorted(keys - set(ABSENT))):
        tags = B8_DATA.get(key) or [tag for word, tag in GUESS if word in key][:1]
        out.append({"id": i + 1, "aff_key": key, "name": "Product " + key, "url": "https://example.invalid/" + key, "tags": tags, "grit": None})
    return out


LIST = r"""
(() => {
  const mode = %s, rows = %s;
  window.__warns = []; window.__listAt = 0;
  const warn = console.warn;
  console.warn = function () {
    window.__warns.push({ text: Array.from(arguments).join(' '), empty: typeof affiliateLinksData !== 'undefined' && !Object.keys(affiliateLinksData).length });
    return warn.apply(console, arguments);
  };
  const client = window.supabase.createClient(), from = client.from;
  client.from = table => table !== 'affiliate_materials' ? from(table) : { select: () => new Promise(done => {
    const answer = () => { window.__listAt = 1; done(mode === 'unavailable' ? { data: null, error: { message: 'the list is unavailable' } } : { data: rows, error: null }); };
    if (mode === 'late') setTimeout(answer, 3000); else answer();
  }) };
})();
"""

READ = r"""(() => { const box = document.getElementById('affiliateLinksContainer'), list = document.getElementById('affiliateLinksList');
  return [box ? getComputedStyle(box).display !== 'none' : null, [...(list ? list.children : [])].flatMap(li => [
    'heading: ' + li.querySelector('.mp-affiliate-section-name').textContent,
    ...[...li.querySelectorAll('.mp-affiliate-sublist a')].map(a => a.textContent + ' -> ' + a.getAttribute('href'))])]; })()"""


def walk(base, page, mode, data):
    br = sip.Browser(width=1280, height=900)
    try:
        br.ws.call("Network.enable")
        br.ws.call("Network.setBlockedURLs", {"urls": ["*google-analytics*", "*googletagmanager*", "*doubleclick*", "*googlesyndication*", "*connect.facebook*"]})
        cfg = {"user": None, "profile": None, "rows": [], "data": {}, "dup": None}
        br.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": sip.FAKE % json.dumps(cfg) + LIST % (json.dumps(mode), json.dumps(data))})
        br.ws.call("Page.navigate", {"url": "%s/%s.html" % (base, page)}); br.ws.wait_event("Page.loadEventFired")
        time.sleep(0.8)
        early = None
        if mode == "late":
            # controls are used before the list has arrived, then the list arrives
            count = br.ev(CONTROLS)
            for i in range(min(count, 6)):
                br.ev("window.__steps[%d]()" % i); time.sleep(0.04)
            early = br.ev("[window.__listAt, %s]" % READ)
            for _ in range(80):
                if br.ev("window.__listAt"):
                    break
                time.sleep(0.1)
            time.sleep(0.5)
            br.ws.call("Page.navigate", {"url": "%s/%s.html" % (base, page)}); br.ws.wait_event("Page.loadEventFired")
            time.sleep(0.2)
            br.ev("(() => { const e = document.querySelector('input[type=number]'); if (e) { e.value = '10'; e.dispatchEvent(new Event('input', {bubbles: true})); } return 1; })()")
            time.sleep(4.0)
        else:
            time.sleep(1.2)
        arrived = br.ev(READ)
        count = br.ev(CONTROLS)
        readings = [br.ev(READ)]
        for i in range(count):
            br.ev("window.__steps[%d]()" % i); time.sleep(0.04)
            readings.append(br.ev(READ))
        return {"early": early, "arrived": arrived, "readings": readings, "warns": br.ev("window.__warns")}
    finally:
        br.close()


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    data, seen, results = rows(), {}, []

    def check(name, ok, detail=""):
        results.append(bool(ok))
        print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:600],)))

    try:
        for page in CALCS:
            seen[page] = {mode: walk(base, page, mode, data) for mode in MODES}
            got = seen[page]
            early = [w["text"] for mode in MODES for w in got[mode]["warns"] if w["empty"] and "not found" in w["text"]]
            check("%s: no \"not found\" warning while the list is empty" % page, not early, "%d warnings, first: %s" % (len(early), early[:2]))
            shown = sum(len(r[1]) for r in got["prompt"]["readings"])
            check("%s: a prompt list shows links" % page, shown and any(r[0] for r in got["prompt"]["readings"]), shown)
            differs = [i for i, (a, b) in enumerate(zip(got["prompt"]["readings"], got["late"]["readings"])) if a != b]
            check("%s: a list that arrives late ends with the same links, step for step" % page,
                  len(got["prompt"]["readings"]) == len(got["late"]["readings"]) and not differs, (differs[:5], len(got["late"]["readings"])))
            linked = [r for r in got["unavailable"]["readings"] if any(" -> " in line for line in r[1])]
            check("%s: an unavailable list shows no link" % page, not linked, linked[:1])
    finally:
        srv.shutdown()
    if "--dump" in sys.argv:
        with open(sys.argv[sys.argv.index("--dump") + 1], "w", encoding="utf-8") as f:
            json.dump({page: {mode: {k: v for k, v in got.items() if k != "warns"} for mode, got in modes.items()} for page, modes in seen.items()}, f, indent=0)
    print("%d of %d checks passed" % (sum(results), len(results)))
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
