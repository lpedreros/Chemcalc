"""The answer strip on the five calculators: there while the answer is off screen, gone while it shows.

    python tools/verify/answer_strip_check.py                  every section (exit code 0 only if every check passes)
    python tools/verify/answer_strip_check.py --only cloth     cloth, awlgrip, alexseal, mekpcalc or epifanespoly

Drives the real pages in headless Chrome/Edge at 390 and 1440 px with Supabase and analytics blocked. The related
products are stand-ins, enough of them to make each results panel taller than the window. CHEMCALC_SITE points it at
another tree. DevTools port 9387.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, threading, time

import batch_1212_check as b
import save_in_place_check as sip

sip.PORT = 9387
BLOCK = b.BLOCK + ["*ipapi.co*", "*botpress*"]
SIZES = {"phone": (390, 844), "computer": (1440, 900)}

STAND_INS = """(() => { for (let i = 0; i < 60; i++) affiliateLinksData['stand_in_' + i] = { id: i, name: 'Stand-in product ' + i,
  url: 'https://example.invalid/' + i, tags: ['universal', 'ppe'], grit: null };
  window.dispatchEvent(new CustomEvent('affiliateLinksReady')); return 1; })()"""

# The page draws a list of its own on these two, one product per key: the stand-ins go under the keys it asks for.
ASKED_FOR = """(() => { const real = affiliateLinksData; window.affiliateLinksData = new Proxy(real, { get: (t, k) => k in t ? t[k]
  : typeof k === 'string' ? { id: k, name: 'Stand-in product for ' + k.replace(/_/g, ' '), url: 'https://example.invalid/' + k, tags: ['ppe'], grit: null } : undefined });
  return 1; })()"""

STRIP = r"""(() => { const s = document.querySelector('.mp-answer-strip'); if (!s) return null;
  const r = s.getBoundingClientRect(), shown = s.getClientRects().length > 0;
  const text = c => (s.querySelector(c) || {}).textContent || '';
  return { shown, parts: [...s.querySelectorAll('.mp-answer-part')].map(p => [p.children[0].textContent, p.children[1].textContent]),
    line: text('.mp-answer-line'), caution: !!s.querySelector('.mp-answer-caution'), top: r.top, left: r.left, width: r.width,
    height: r.height, overflow: s.scrollWidth > s.clientWidth + 1, name: s.textContent.replace(/\s+/g, ' ').trim(),
    live: !!s.closest('[aria-live]') || !!s.querySelector('[aria-live],[role=status],[role=alert]'), z: getComputedStyle(s).zIndex }; })()"""

PANEL = r"""(() => { const p = document.querySelector('.mp-results-panel').getBoundingClientRect();
  return { top: p.top, left: p.left, width: p.width, height: p.height, window: window.innerHeight }; })()"""

# What the panel itself shows for each part, read the plain way: the first text of the element, long unit names shortened.
SHOWN = r"""(ids => ids.map(id => { const e = document.getElementById(id); if (!e || !e.getClientRects().length) return null;
  const first = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('') || e.textContent;
  return first.replace(/\s*\([^)]*\)/g, '').trim().replace('Gallons', 'gal').replace('Quarts', 'qt').replace('Liters', 'L'); }))"""


def settle():
    time.sleep(0.35)


def strip(p):
    settle()
    return p.ev(STRIP)


def scroll(p, to):
    p.ev("window.scrollTo(0, %s), 1" % to)
    settle()


# To the last field: the bottom of the form at the bottom of the window.
def to_last_field(p):
    scroll(p, "document.querySelector('.mp-split > *').getBoundingClientRect().bottom + window.scrollY - window.innerHeight")


def fill(p, page):
    if page == "clothcalc":
        p.setv("material-type-1", "csm_1.5", ("change",)); p.setv("surface", "foam", ("change",))
        p.setv("area-count", "2"); p.setv("length", "71"); p.setv("width", "48"); p.setv("result-volume-unit", "floz", ("change",))
    elif page in ("awlgrip", "alexseal"):
        p.click('.mp-unit-btn[data-input="areaVolume"]'); p.setv("inputValue", "100")
    elif page == "mekpcalc":
        p.setv("resinVolume", "32"); p.setv("ambientTemp", "72")
    else:
        p.click('.mp-unit-btn[data-input-mode="volume"]'); p.setv("volumeUnit", "ccs", ("change",)); p.setv("totalVolume", "750")


AMOUNT_IDS = {
    "clothcalc": (["resin-volume", "mekp-ccs"], ["Resin", "MEKP"]),
    "awlgrip": (["resultPaint", "resultConverter", "resultReducer", "resultAccelerator"], ["Base", "Converter", "Reducer", "Accelerator"]),
    "alexseal": (["resultPaint", "resultConverter", "resultReducer", "resultAccelerator"], ["Base", "Converter", "Reducer", "Accelerator"]),
    "mekpcalc": (["mekpHeroValue", "mekpHeroDrops"], ["MEKP", "Drops"]),
    "epifanespoly": (["resultBase", "resultHardener"], ["Component A", "Component B"]),
}


def expected(p, page):
    ids, labels = AMOUNT_IDS[page]
    values = p.ev("%s(%s)" % (SHOWN, json.dumps(ids)))
    return [[label, value + (" cc" if i == "mekpHeroValue" else "")] for i, label, value in zip(ids, labels, values) if value]


def start(br, p, page, size):
    width, height = SIZES[size]
    br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": size == "phone"})
    br.ws.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-reduced-motion", "value": "reduce"}]})
    p.go("/%s.html" % page)
    if page in ("awlgrip", "alexseal", "epifanespoly"):
        p.ev(ASKED_FOR)
    p.ev(STAND_INS)
    fill(p, page)
    # every Related Products section open, as a visitor can leave them
    p.ev("document.querySelectorAll('.mp-affiliate-toggle[aria-expanded=false]').forEach(t => t.click()), 1")
    if page != "clothcalc":
        # a taller panel than the stand-ins of a short list give
        p.ev("(() => { const l = document.querySelector('.mp-results-panel'); const d = document.createElement('div'); d.style.height = window.innerHeight + 'px'; l.appendChild(d); return 1; })()")
    scroll(p, 0)


def common(br, p, page, size):
    tag = "%s %s:" % (page, size)
    start(br, p, page, size)
    box = p.ev(PANEL)
    b.check("%s the results panel is taller than the window" % tag, box["height"] > box["window"], box)
    b.check("%s no strip while the site menu is on screen" % tag, not strip(p)["shown"], strip(p))
    if size == "phone":
        to_last_field(p)
    else:
        scroll(p, "document.querySelector('.mp-results-panel').getBoundingClientRect().top + window.scrollY + 700")
    s, box = strip(p), p.ev(PANEL)
    b.check("%s the strip is there once the answer is off screen" % tag, s["shown"] and s["top"] == 0, (s, box))
    b.check("%s it shows everything that gets poured, the same digits as the panel" % tag,
            s["parts"] == expected(p, page) and len(s["parts"]) >= 2, (s["parts"], expected(p, page)))
    wide = (abs(s["left"] - box["left"]) < 1 and abs(s["width"] - box["width"]) < 1) if size == "computer" else (s["left"] == 0 and s["width"] == SIZES[size][0])
    b.check("%s it is %s, about a thumb high, under the dialogs, and not read out on its own" % (tag, "as wide as the results column" if size == "computer" else "the full width of the screen"),
            wide and 44 <= s["height"] <= 120 and not s["overflow"] and int(s["z"]) < 1040 and not s["live"] and s["name"].startswith("Show the full answer"), (s, box))
    br.ws.call("Emulation.setEmulatedMedia", {"media": "print"})
    b.check("%s it never prints" % tag, not p.ev("document.querySelector('.mp-answer-strip').getClientRects().length"), None)
    br.ws.call("Emulation.setEmulatedMedia", {"media": "", "features": [{"name": "prefers-reduced-motion", "value": "reduce"}]})
    p.click(".mp-answer-strip")
    s, box = strip(p), p.ev(PANEL)
    b.check("%s a tap brings the full answer into view, and the strip goes" % tag,
            not s["shown"] and abs(box["top"]) < 2 and p.ev("document.activeElement === document.querySelector('.mp-results-panel')"), (s, box))
    scroll(p, "document.querySelector('.mp-split').getBoundingClientRect().bottom + window.scrollY")
    b.check("%s it is gone below the calculator" % tag, not strip(p)["shown"], strip(p))
    b.check("%s no page errors" % tag, p.errs() == [], p.errs())


def keyboard(br, p):
    start(br, p, "clothcalc", "phone")
    to_last_field(p)
    p.ev("document.querySelector('.mp-answer-strip').focus(), 1")
    for kind in ("keyDown", "keyUp"):
        br.ws.call("Input.dispatchKeyEvent", {"type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": "\r" if kind == "keyDown" else ""})
    settle()
    b.check("it works from the keyboard", abs(p.ev(PANEL)["top"]) < 2 and not strip(p)["shown"], p.ev(PANEL))


def cloth(br, p):
    for size in SIZES:
        common(br, p, "clothcalc", size)
    keyboard(br, p)
    start(br, p, "clothcalc", "phone")
    p.setv("resin-type", "epoxy", ("change",))
    to_last_field(p)
    s = strip(p)
    pair = p.ev("%s(['hardener-amount'])" % SHOWN)[0]
    b.check("cloth epoxy: Resin and Hardener, as the panel's Resin : Hardener box has them",
            [x[0] for x in s["parts"]] == ["Resin", "Hardener"] and " : ".join(x[1] for x in s["parts"]) == pair, (s["parts"], pair))
    p.setv("surface", "", ("change",))
    s = strip(p)
    b.check("cloth with no answer: the strip says what is still missing",
            s["shown"] and s["parts"] == [] and s["line"] == p.text("cloth-missing") and s["line"].startswith("Pick"), s)
    p.setv("length", "")
    b.check("cloth with no size: no strip", not strip(p)["shown"], strip(p))


def awlgrip(br, p):
    for size in SIZES:
        common(br, p, "awlgrip", size)
    start(br, p, "awlgrip", "phone")
    to_last_field(p)
    s = strip(p)
    b.check("awlgrip: no caution on a plain job", s["shown"] and not s["caution"], s)
    p.ev("(() => { const c = document.getElementById('reducerChoice'), o = [...c.options].map(x => x.value).filter(Boolean); c.value = o[o.length - 1]; c.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()")
    b.check("awlgrip: a reducer outside the suggested range is a caution",
            "Outside the suggested range" in (p.text("reducerChoiceNote") or "") and strip(p)["caution"], (p.text("reducerChoiceNote"), strip(p)))
    p.ev("(() => { const c = document.getElementById('reducerChoice'); c.selectedIndex = 0; c.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()")
    p.setv("awlgripTemp", "110")
    b.check("awlgrip: a temperature outside the maker's application range is a caution", strip(p)["caution"], (p.text("resultRangeNote"), strip(p)))
    p.setv("awlgripTemp", "77"); p.setv("paintType", "awlgriphdtclear", ("change",))
    labels = [x[0] for x in strip(p)["parts"]]
    b.check("awlgrip HDT Clear: the parts carry the page's words", labels == ["Base", "Curing Solution", "Activator"], labels)
    start(br, p, "awlgrip", "phone")
    br.ws.call("Emulation.setDeviceMetricsOverride", {"width": 320, "height": 640, "deviceScaleFactor": 1, "mobile": True})
    to_last_field(p)
    s = strip(p)
    b.check("awlgrip at 320 px: four parts fit, in two rows at most", len(s["parts"]) == 4 and not s["overflow"] and s["height"] <= 90, s)
    p.setv("inputValue", "")
    b.check("awlgrip with no amount: no strip", not strip(p)["shown"], strip(p))


def alexseal(br, p):
    for size in SIZES:
        common(br, p, "alexseal", size)


def mekpcalc(br, p):
    for size in SIZES:
        common(br, p, "mekpcalc", size)
    start(br, p, "mekpcalc", "phone")
    to_last_field(p)
    b.check("mekp on recommendation: no caution", strip(p)["shown"] and not strip(p)["caution"], strip(p))
    p.setv("ambientTemp", "55")
    b.check("mekp at 55 degrees: 3.0% (Caution!) is a caution",
            "Caution" in p.text("mekpCompareRecommended") and strip(p)["caution"], (p.text("mekpCompareRecommended"), strip(p)))
    p.setv("ambientTemp", "72")
    p.ev("(() => { const s = document.getElementById('customPercentage'); s.value = s.max; s.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()")
    b.check("mekp off recommendation is a caution", strip(p)["caution"], (p.text("mekpStatusPill"), strip(p)))


def epifanespoly(br, p):
    for size in SIZES:
        common(br, p, "epifanespoly", size)
    start(br, p, "epifanespoly", "phone")
    p.setv("volumeUnit", "grams", ("change",)); p.setv("totalVolume", "750")
    to_last_field(p)
    s = strip(p)
    b.check("epifanes by weight: the weights, as the panel has them",
            s["shown"] and s["parts"] == expected(p, "epifanespoly") and s["parts"][0][1].endswith("g"), (s["parts"], expected(p, "epifanespoly")))


SECTIONS = {"cloth": cloth, "awlgrip": awlgrip, "alexseal": alexseal, "mekpcalc": mekpcalc, "epifanespoly": epifanespoly}


def main():
    only = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else list(SECTIONS)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for name in only:
            br = sip.Browser(width=1440, height=900)
            try:
                br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
                SECTIONS[name](br, b.Page(br, base))
            except Exception as e:
                b.check("%s ran to the end" % name, False, str(e)[:300])
            finally:
                br.close()
    finally:
        srv.shutdown()
    print("%d of %d checks passed" % (sum(b.results), len(b.results)))
    sys.exit(0 if b.results and all(b.results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
