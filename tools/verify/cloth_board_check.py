"""The cloth calculator: nothing is answered until everything is picked, and the answer says what it counted.

    python tools/verify/cloth_board_check.py                 every section (exit code 0 only if every check passes)
    python tools/verify/cloth_board_check.py --only switch   picks, switch, answer, epoxy, send or phone

Drives the real page in headless Chrome/Edge with Supabase and analytics blocked. No email is sent: the send function is
replaced in the page. CHEMCALC_SITE points it at another tree. DevTools port 9385.
"""
import sys
sys.dont_write_bytecode = True
import base64, http.server, json, re, threading, time

import batch_1212_check as b
import save_in_place_check as sip
from common import REPO

sip.PORT = 9385
BLOCK = b.BLOCK + ["*ipapi.co*", "*botpress*"]

IMPERIAL = ["csm_0.75", "csm_1.5", "csm_2.0", "wr_18", "wr_24", "combo_1708", "combo_1808", "cloth_4", "cloth_6", "cloth_10",
            "carbon_5.7", "carbon_11", "kevlar_5"]
METRIC = ["csm_225gsm", "csm_450gsm", "csm_600gsm", "wr_600gsm", "wr_800gsm", "combo_800gsm", "combo_850gsm", "cloth_135gsm",
          "cloth_200gsm", "cloth_340gsm", "carbon_200gsm", "carbon_370gsm", "kevlar_170gsm"]
NOTE_END = "Board soak amounts are supplier figures at the high end; dry or rough boards can take more."
SENTENCE = ("For 1 board or spot of 71 x 48 in: 2 layers of CSM (1.5 oz/sq ft) on Coosa or foam board, one side soaked. "
            "That is 2 pieces this size in all.")
BOTH = "Pick the mat for Layer 1 and what you’re laying it on to see your answer."

# What a visitor can see of the answer: the amounts, the buttons that carry them away, and the line that stands in for them.
STATE = r"""(() => { const seen = e => !!e && e.getClientRects().length > 0;
  const t = id => { const e = document.getElementById(id); return seen(e) ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
  const panel = document.getElementById('results'), sheet = document.getElementById('printLetterhead');
  return { panel: seen(panel), panelText: seen(panel) ? panel.innerText.replace(/\s+/g, ' ').trim() : '', missing: t('cloth-missing'),
    hero: t('resin-volume'), area: t('total-area'), counted: t('cloth-counted'), board: t('split-board'), cloth: t('split-cloth'),
    mekp: t('mekp-ccs'), hardener: t('hardener-amount'), print: seen(document.getElementById('printButton')),
    email: seen(document.querySelector('.email-capture-box')), sides: seen(document.getElementById('sides-group')),
    sheet: sheet ? sheet.textContent.replace(/\s+/g, ' ') : '', sheetValue: (document.querySelector('.print-lh-primary-value') || {}).textContent || '',
    note: t('cloth-estimates-note'), last: !!window._ccLastCalc }; })()"""

PICKS = "[...document.querySelectorAll('select.material-type')].map(s => s.value)"

SIGN_IN = """(() => { window.getAuthState = () => ({ user: { email: 'person@example.test' } }); window.markEmailCaptured = async () => {};
  Object.defineProperty(_sb, 'functions', { configurable: true, get: () => ({ invoke: async (n, o) => { window.__sent = o.body; return { data: {}, error: null }; } }) });
  window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: window.getAuthState() })); return 1; })()"""


def layer(p, n, key):
    p.ev("(() => { const s = document.querySelectorAll('select.material-type')[%d]; s.value = %s; s.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()" % (n, json.dumps(key)))
    time.sleep(0.1)


def state(p):
    time.sleep(0.15)
    return p.ev(STATE)


def size(p, length="71", width="48"):
    p.setv("length", length); p.setv("width", width); p.setv("result-volume-unit", "floz", ("change",))


def no_answer(s, line):
    return (s["panel"] and s["missing"] == line and s["panelText"] == "Resin Results " + line and s["hero"] is None and s["area"] is None
            and s["counted"] is None and s["board"] is None and not s["print"] and not s["email"] and not s["last"]
            and s["sheetValue"] == "—" and line in s["sheet"])


def picks(br, p):
    p.go("/clothcalc.html")
    s = state(p)
    b.check("first load: the layer and the surface start unpicked, and nothing is shown before the dimensions",
            p.ev(PICKS) == [""] and p.ev("document.getElementById('surface').value") == "" and not s["panel"] and not s["sides"], (p.ev(PICKS), s["panelText"]))
    size(p)
    s = state(p)
    b.check("dimensions only: one line names both picks, with no amount on screen or on the sheet, no print and no email", no_answer(s, BOTH), s)
    b.check("dimensions only: nothing is logged", p.ev("window.__logged.length") == 0, p.ev("window.__logged"))
    layer(p, 0, "csm_1.5")
    s = state(p)
    b.check("a mat picked: the line asks only for what it goes on", no_answer(s, "Pick what you’re laying it on to see your answer."), s)
    p.setv("surface", "foam", ("change",))
    s = state(p)
    b.check("both picked: the answer shows and the line is gone", s["missing"] is None and s["hero"] and s["print"] and s["sides"] and s["last"], s)
    p.click("#add-layer-btn")
    s = state(p)
    b.check("a second layer starts unpicked, whatever Layer 1 is set to", p.ev(PICKS) == ["csm_1.5", ""], p.ev(PICKS))
    b.check("with Layer 2 unpicked the line names it and every amount is gone",
            no_answer(s, "Pick the mat for Layer 2 to see your answer."), s)
    p.ev("document.querySelector('#results').scrollIntoView(); 1")
    p.click("#add-layer-btn")
    s = state(p)
    b.check("two unpicked layers are both named", no_answer(s, "Pick the mat for Layers 2 and 3 to see your answer."), s["missing"])
    p.setv("surface", "", ("change",))
    s = state(p)
    b.check("with the surface unpicked too, the one line names everything",
            no_answer(s, "Pick the mat for Layers 2 and 3, and what you’re laying it on to see your answer."), s["missing"])
    p.setv("surface", "cured", ("change",)); layer(p, 1, "csm_1.5"); layer(p, 2, "csm_1.5")
    for bad in ("", "0", "1.5", "-2"):
        p.setv("area-count", bad)
        s = state(p)
        b.check("how many boards or spots = %r: no amount, and the line asks for a whole number" % bad,
                no_answer(s, "Enter how many boards or spots as a whole number to see your answer.") and p.ev("document.getElementById('area-count').value") == bad, s["missing"])
    p.setv("area-count", "1")
    one = state(p)["area"]
    p.setv("area-count", "2")
    two = state(p)["area"]
    figures = lambda t: [float(x) for x in re.findall(r"[\d.]+(?= (?:m²|ft²))", t or "")]
    b.check("2 boards or spots: Total Area shows the whole area", figures(one) == [2.2, 23.67] and figures(two) == [4.4, 47.33], (one, two))
    b.check("picks: no page errors", p.errs() == [], p.errs())

    br.ws.call("Page.navigate", {"url": p.base + "/clothcalc.html"}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.5)
    size(p); layer(p, 0, "csm_1.5"); p.setv("surface", "cured", ("change",))
    queued = br.ev("_logTimer !== null")
    p.click("#add-layer-btn")
    b.check("a queued log of the earlier answer is dropped when the answer goes", queued and br.ev("_logTimer === null"), queued)


def switch(br, p):
    p.go("/clothcalc.html")
    size(p)
    went, back = [], []
    for imperial, metric in zip(IMPERIAL, METRIC):
        layer(p, 0, imperial)
        p.click('.mp-unit-btn[data-system="metric"]'); went.append((imperial, p.ev(PICKS)[0], metric))
        p.click('.mp-unit-btn[data-system="imperial"]'); back.append((metric, p.ev(PICKS)[0], imperial))
    b.check("all 13 mats keep their pick going to Metric", all(got == want for _, got, want in went), [x for x in went if x[1] != x[2]])
    b.check("all 13 mats keep their pick coming back to Imperial", all(got == want for _, got, want in back), [x for x in back if x[1] != x[2]])
    layer(p, 0, "")
    p.click('.mp-unit-btn[data-system="metric"]')
    tip = p.text("cloth-mat-tip")
    b.check("an unpicked layer stays unpicked going to Metric", p.ev(PICKS) == [""], p.ev(PICKS))
    p.click('.mp-unit-btn[data-system="imperial"]')
    b.check("...and coming back", p.ev(PICKS) == [""], p.ev(PICKS))
    b.check("the tip on telling the mat follows the unit system",
            tip == "Not sure which mat you have? Cut a 10 x 10 cm square and weigh it. 450 gsm mat weighs 4.5 grams."
            and p.text("cloth-mat-tip").startswith("Not sure which mat you have? Cut a 12 x 12 inch square"), tip)
    b.check("switch: no page errors", p.errs() == [], p.errs())


def answer(br, p):
    p.go("/clothcalc.html")
    size(p); layer(p, 0, "csm_1.5"); p.click("#add-layer-btn"); layer(p, 1, "csm_1.5"); p.setv("surface", "foam", ("change",))
    s = state(p)
    b.check("the sentence under the total", s["counted"] == SENTENCE, s["counted"])
    b.check("it stands between the total and everything else",
            p.ev("document.querySelector('.cloth-result-hero').nextElementSibling.id") == "cloth-counted", "")
    b.check("the split: each pot with its volume and its own MEKP",
            (s["board"] or "").startswith("20.28 fl oz") and "MEKP 12.0 mL" in s["board"]
            and (s["cloth"] or "").startswith("185.62 fl oz") and "MEKP 109.8 mL" in s["cloth"] and s["hero"].startswith("205.90 fl oz") and s["mekp"] == "121.8 mL",
            (s["board"], s["cloth"], s["hero"], s["mekp"]))
    b.check("the estimates note ends with the board soak sentence", (s["note"] or "").endswith(NOTE_END), s["note"])
    row = p.ev("window.__logged[window.__logged.length - 1]")
    i, r = row["inputs"], row["results"]
    b.check("the logged row: areas, surface and sides in the inputs, beside the fields it had",
            (i["areas"], i["surface"], i["sides"], i["layers"], i["length"]["value"], i["resinType"]) == (1, "foam", 1, ["csm_1.5", "csm_1.5"], 71, "polyester"), i)
    b.check("the logged row: the two parts in the results add up to resinVolume",
            abs(r["boardSoak"]["value"] * 33.814 - 20.28) < 0.01 and abs(r["matAndCloth"]["value"] * 33.814 - 185.62) < 0.01
            and abs(r["boardSoak"]["value"] + r["matAndCloth"]["value"] - r["resinVolume"]["value"]) < 1e-9, r)
    layer(p, 1, "wr_18")
    s = state(p)
    b.check("different layers are named each, in order",
            s["counted"] == "For 1 board or spot of 71 x 48 in: 1 layer of CSM (1.5 oz/sq ft), then 1 layer of Woven Roving (18 oz/sq yd) "
                            "on Coosa or foam board, one side soaked. That is 2 pieces this size in all.", s["counted"])
    layer(p, 1, "csm_1.5"); p.setv("area-count", "2"); p.click('.mp-unit-btn[data-sides="2"]'); p.setv("surface", "plywood", ("change",))
    s = state(p)
    b.check("two boards or spots of bare plywood, both sides",
            s["counted"] == "For 2 boards or spots of 71 x 48 in: 2 layers of CSM (1.5 oz/sq ft) on bare plywood, both sides soaked. "
            "That is 4 pieces this size in all.", s["counted"])
    p.setv("surface", "cured", ("change",)); p.setv("area-count", "1")
    s = state(p)
    b.check("cured fiberglass: no split, no sides, no soak words",
            s["counted"] == "For 1 board or spot of 71 x 48 in: 2 layers of CSM (1.5 oz/sq ft) on cured fiberglass, gelcoat or a mold. "
            "That is 2 pieces this size in all."
            and s["board"] is None and s["cloth"] is None and not s["sides"] and "Board soak:" not in s["sheet"], s)
    row = p.ev("window.__logged[window.__logged.length - 1]")
    b.check("cured fiberglass: the logged row has no sides and no board part",
            row["inputs"]["sides"] is None and row["results"]["boardSoak"] is None and row["results"]["matAndCloth"]["value"] > 0, row)
    p.setv("resin-type", "epoxy", ("change",)); p.setv("surface", "plywood", ("change",)); p.click('.mp-unit-btn[data-sides="1"]')
    p.click("#cloth-split"); layer(p, 1, "csm_1.5")
    p.ev("document.querySelectorAll('.layer')[1].querySelector('.remove-layer-btn').click(); 1")
    s = state(p)
    b.check("epoxy: each pot shows its share of the total with its resin and hardener",
            (s["board"] or "").startswith("10.31 fl oz") and "resin 8.59 fl oz : hardener 1.72 fl oz" in s["board"]
            and (s["cloth"] or "").startswith("90.75 fl oz") and "resin 75.62 fl oz : hardener 15.12 fl oz" in s["cloth"] and s["hero"].startswith("101.06 fl oz"),
            (s["board"], s["cloth"], s["hero"]))
    b.check("answer: no page errors", p.errs() == [], p.errs())


# 71 x 48 in, one layer, epoxy: the mat or cloth, what it goes on, soaked sides, mix, then the fluid ounces of the total shown,
# of its resin and hardener, and of the board soak and mat and cloth pots (none where nothing soaks in).
EPOXY_TABLE = [
    ("cloth_6", "cured", 1, "5:1v", 18.82, 15.69, 3.14, None, None),
    ("cloth_6", "cured", 1, "2:1v", 19.25, 12.83, 6.42, None, None),
    ("combo_1708", "cured", 1, "5:1v", 96.80, 80.67, 16.13, None, None),
    ("csm_1.5", "plywood", 1, "5:1v", 101.06, 84.21, 16.84, 10.31, 90.75),
    ("csm_1.5", "foam", 1, "5:1v", 110.57, 92.14, 18.43, 19.83, 90.75),
    ("csm_1.5", "foam", 2, "2:1v", 133.36, 88.91, 44.45, 40.55, 92.81),
    ("cloth_6", "plywood", 1, "100:45w", 29.82, 19.65, 10.17, 10.55, 19.27),
]
TOGETHER = "Average Cloth to Resin Ratio: 1:1.40 by weight, resin and hardener together"


def epoxy(br, p):
    p.go("/clothcalc.html"); p.ev(SIGN_IN)
    size(p); p.setv("resin-type", "epoxy", ("change",))
    for mat, surface, sides, mix, *want in EPOXY_TABLE:
        layer(p, 0, mat); p.setv("surface", surface, ("change",)); p.setv("epoxy-mix-ratio", mix, ("change",))
        if surface != "cured":
            p.click('.mp-unit-btn[data-sides="%d"]' % sides)
        s = state(p)
        figures = lambda text: [float(x) for x in re.findall(r"[\d.]+(?= fl oz)", text or "")]
        got = figures(s["hero"])[:1] + figures(s["hardener"])[:2] + [(figures(s[pot]) or [None])[0] for pot in ("board", "cloth")]
        b.check("epoxy %s on %s, %s side(s), %s: total %s, resin : hardener %s : %s, board %s, mat and cloth %s" % (mat, surface, sides, mix, *want),
                len(got) == len(want) and all(a == w if a is None or w is None else abs(a - w) <= 0.0101 for a, w in zip(got, want)), got)
    layer(p, 0, "cloth_6"); p.setv("epoxy-mix-ratio", "5:1v", ("change",)); p.setv("surface", "cured", ("change",))
    s = state(p)
    p.ev("window.__sent = null; 1"); p.click("#btnEmailResults"); time.sleep(0.5)
    html = (p.ev("window.__sent || null") or {}).get("resultsHtml", "")
    line = p.text("cloth-resin-ratio")
    b.check("epoxy: the ratio line says resin and hardener together, on screen, on the printed sheet and in the email",
            line == TOGETHER and TOGETHER in s["sheet"] and TOGETHER in html, (line, TOGETHER in s["sheet"], TOGETHER in html))
    r = p.ev("window.__logged[window.__logged.length - 1].results")
    b.check("epoxy: the logged resin and hardener weights add up to the logged total weight",
            abs(r["hardener"]["resinWeight"]["value"] + r["hardener"]["hardenerWeight"]["value"] - r["resinWeight"]["value"]) < 1e-9, r)
    p.setv("resin-type", "polyester", ("change",))
    b.check("polyester: the ratio line is as it was", p.text("cloth-resin-ratio") == "Average Cloth to Resin Ratio: 1:1.40 by weight", p.text("cloth-resin-ratio"))
    b.check("epoxy: no page errors", p.errs() == [], p.errs())


def send(br, p):
    limit = int(re.search(r"MAX_RESULTS_HTML\s*=\s*(\d+)", (REPO / "supabase/functions/send-results/handler.ts").read_text(encoding="utf-8")).group(1))
    pages = lambda: len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", base64.b64decode(br.ws.call("Page.printToPDF", {"printBackground": True})["data"])))

    def email():
        p.ev("window.__sent = null; 1"); p.click("#btnEmailResults"); time.sleep(0.5)
        return (p.ev("window.__sent || null") or {}).get("resultsHtml", "")

    p.go("/clothcalc.html"); p.ev(SIGN_IN)
    size(p); layer(p, 0, "csm_1.5"); p.click("#add-layer-btn"); layer(p, 1, "csm_1.5"); p.setv("surface", "foam", ("change",))
    s = state(p); html = email()
    parts = [SENTENCE, "Board soak: 20.28 fl oz", "MEKP 12.0 mL", "Mat and cloth: 185.62 fl oz", "MEKP 109.8 mL", NOTE_END]
    b.check("the email carries the sentence, the split and the note (captured, not sent)", all(x in html for x in parts) and len(html) <= limit, ([x for x in parts if x not in html], len(html)))
    b.check("the printed sheet carries the same", all(x in s["sheet"] for x in parts), [x for x in parts if x not in s["sheet"]])
    b.check("the printed sheet is one page", pages() == 1)
    p.setv("surface", "cured", ("change",)); state(p); html = email()
    b.check("with nothing to soak the email has the sentence and no split", "cured fiberglass" in html and "Board soak:" not in html and "Mat and cloth:" not in html, html[-200:])
    p.setv("resin-type", "epoxy", ("change",)); p.setv("epoxy-mix-ratio", "100:45w", ("change",)); p.setv("surface", "plywood", ("change",))
    p.click('.mp-unit-btn[data-sides="2"]'); p.setv("resin-cost", "149.99"); p.setv("area-count", "12")
    others = ["wr_24", "combo_1708", "cloth_10", "carbon_5.7", "kevlar_5", "csm_2.0"]
    for n, key in enumerate(others, start=2):
        p.click("#add-layer-btn"); layer(p, n, key)
    s = state(p); html = email()
    b.check("the longest case tried, 8 different layers in epoxy with a price: the email is within the server's %d characters" % limit,
            "Board soak:" in html and len(html) <= limit, len(html))
    b.check("...and the sheet is one page", pages() == 1)
    b.check("send: no page errors", p.errs() == [], p.errs())


def phone(br, p):
    for width in (320, 390):
        br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": 844, "deviceScaleFactor": 1, "mobile": True})
        p.go("/clothcalc.html")
        size(p); s = state(p)
        over = p.ev("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        b.check("%d px, waiting: nothing runs off the side" % width, over <= 0 and s["missing"] == BOTH, (over, s["missing"]))
        layer(p, 0, "combo_1808"); p.setv("surface", "foam", ("change",)); state(p)
        over = p.ev("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        wide = p.ev("""[...document.querySelectorAll('.mp-calc-app input, .mp-calc-app select, .mp-calc-app button, .mp-calc-app p, .mp-compare-box')]
          .filter(e => e.getClientRects().length && e.getBoundingClientRect().width > 2 && e.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5)
          .map(e => e.id || e.className)""")
        b.check("%d px, answered: nothing runs off the side" % width, over <= 0 and wide == [], (over, wide))
        heights = p.ev("""['area-count', 'surface', 'material-type-1'].map(i => document.getElementById(i))
          .concat([...document.querySelectorAll('.mp-unit-btn[data-sides]')]).map(e => Math.round(e.getBoundingClientRect().height))""")
        b.check("%d px: the new fields are at least as tall as the page's other fields" % width, min(heights) >= 38, heights)
    br.ws.call("Emulation.clearDeviceMetricsOverride")
    b.check("phone: no page errors", p.errs() == [], p.errs())


SECTIONS = {"picks": picks, "switch": switch, "answer": answer, "epoxy": epoxy, "send": send, "phone": phone}


def main():
    only = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else list(SECTIONS)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for name in only:
            br = sip.Browser(width=1280, height=1000)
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
