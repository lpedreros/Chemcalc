"""S1 text checks on the real pages in headless Chrome/Edge: the cloth calculator's temperature hint (Celsius first when
Celsius is selected; Fahrenheit text unchanged), the cloth estimated cost (a dash until a resin cost is entered), the MEKP
Pro Quick Reference list, the estimate scope hint ("Pro users"), the Awlgrip card text and JSON-LD on calculators.html, and
the Awlgrip product lists on index.html (the blurb) and awlgrip.html (meta, og and twitter descriptions, JSON-LD), with
every JSON-LD block on those two pages parsing.

    python tools/verify/s1_text_check.py          all cases (exit code 0 only if every case passes)

Stdlib only. Needs Chrome or Edge (CHEMCALC_BROWSER overrides the path). Serves the site folder itself (CHEMCALC_SITE
overrides it, for example a freeze.py copy); DevTools port 9372, so run one browser test at a time. Analytics hosts and
Supabase are blocked, so nothing is logged or sent.
"""
import http.server, json, sys, threading, time

from save_in_place_check import Browser, Site

HOOK = r"""
(() => {
  window.__errs = [];
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
})();
"""
BLOCK = ["*supabase.co*", "*google-analytics*", "*analytics.google*", "*googletagmanager*", "*doubleclick*", "*facebook*", "*paypal*"]

# The sentence after the dash: Editor-approved copy, unchanged by this batch.
POLY = ["the cure doesn't slow, it stops; warm the shop or walk away.",
        "the resin's in no rush, and it shows; expect a longer, unhurried cure.",
        "the resin behaves exactly as promised, which is rarer than you'd think.",
        "the clock speeds up here; mix only what you can use before it notices.",
        "this resin is already halfway to setting before you've finished stirring; mix small, move fast.",
        "the catalyzed resin can kick in the can before you've used a drop; don't mix here."]
EPOXY = ["this epoxy isn't curing, it's hibernating, and it won't wake without added heat, so warm the shop or don't start.",
         "cure is possible, just reluctant; give it the time it's clearly asking for.",
         "everything behaves, the resin included; enjoy the calm while it lasts.",
         "the reaction quickens, and so should you; pot life is shorter than it looks.",
         "pot life is vanishing fast, and a rushed cure turns brittle; keep batches small.",
         "enough curing resin in one pot can run away with its own heat; don't mix a batch here."]
# (resin, unit, temperatures one per band, range texts one per band). The Fahrenheit ranges are the f9ba3ee text.
CASES = [
    ("polyester", "fahrenheit", [50, 62, 70, 80, 90, 100], ["Below 60°F", "60–65°F", "65–75°F", "75–85°F", "85–95°F", "95°F and above"], POLY),
    ("polyester", "celsius", [10, 17, 20, 26, 32, 40], ["Below 15.6°C (60°F)", "15.6–18.3°C (60–65°F)", "18.3–23.9°C (65–75°F)", "23.9–29.4°C (75–85°F)",
                                                         "29.4–35°C (85–95°F)", "35°C (95°F) and above"], POLY),
    ("epoxy", "fahrenheit", [50, 57, 65, 75, 85, 95], ["Below 55°F", "55–60°F", "60–70°F", "70–80°F", "80–90°F", "90°F and above"], EPOXY),
    ("epoxy", "celsius", [10, 14, 18, 24, 30, 35], ["Below 12.8°C (55°F)", "12.8–15.6°C (55–60°F)", "15.6–21.1°C (60–70°F)", "21.1–26.7°C (70–80°F)",
                                                     "26.7–32.2°C (80–90°F)", "32.2°C (90°F) and above"], EPOXY),
]
PRO_LIST = ["Hot weather (85°F and above): Drop to 1% to extend pot life.",
            "Warm weather (75–85°F): Use 1.5%.",
            "Mild weather (65–75°F): Use 2%.",
            "Cold weather (<65°F): Increase to 2.5% from 60–65°F and 3% below 60°F for full cure.",
            "Duratec 904-001: Use 2% for a tack-free finish coat.",
            "Never exceed 3% — excess catalyst weakens the laminate.",
            "Email results — Use the “Email Me Results” button to send a copy to yourself or your client."]
SCOPE_HINT = "Optional. Appears on all printed/exported estimates for Pro users."
AWLGRIP = "Get accurate mixing ratios for Awlgrip topcoats, Awlcraft 2000/3000, Awlcraft SE, Awlgrip HDT Clear, and 545 Epoxy Primer for a professional finish on your boat."
# awlgrip.html head: the meta description and the JSON-LD description share one sentence.
AWL_DESC = ("Calculate precise mix ratios for Awlgrip Topcoat, Awlcraft 2000/3000, 545 Epoxy Primer, Awlcraft SE, and Awlgrip HDT Clear. "
            "Ensure perfect results for spray or brush/roll application with ChemCalc's free calculator. Supports imperial/metric units and provides coverage estimates.")
AWL_OG = ("Get accurate mix ratios for Awlgrip, Awlcraft 2000/3000, 545 Primer, Awlcraft SE, and Awlgrip HDT Clear, "
          "including paint, catalyst, and reducer volumes. Supports spray/brush, imperial/metric.")
AWL_TW = "Calculate precise mix ratios for Awlgrip, Awlcraft 2000/3000, 545 Primer, Awlcraft SE, and Awlgrip HDT Clear. Supports spray/brush, imperial/metric."

results = []
def check(label, ok, detail=""):
    results.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + label + ((" -- " + str(detail)) if not ok and detail != "" else ""))


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    br = Browser(width=1280, height=1000)
    br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
    br.open(base + "/clothcalc.html", HOOK)

    def ev(js): return br.ev(js)
    def goto(page):
        br.ws.call("Page.navigate", {"url": base + "/" + page}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.2)
    def setv(i, v, evs=("input", "change")):
        ev("(() => { const e = document.getElementById(%s); e.value = %s; %s return 1; })()" % (json.dumps(i), json.dumps(v),
           " ".join("e.dispatchEvent(new Event(%s, {bubbles: true}));" % json.dumps(t) for t in evs))); time.sleep(0.2)
    def text(js): return ev(js)

    try:
        print("=== Cloth temperature hint ===")
        for resin, unit, temps, ranges, sentences in CASES:
            goto("clothcalc.html")
            ev("document.querySelector('button.mp-unit-btn[data-tempunit=\"%s\"]').click(); 1" % unit); time.sleep(0.3)
            setv("resin-type", resin, ("change",))
            bad = []
            for t, r, s in zip(temps, ranges, sentences):
                setv("temperature", str(t))
                got = text("document.getElementById('cloth-temp-advisory').textContent.trim()")
                if got != r + " — " + s: bad.append((t, got))
            label = "Fahrenheit text identical to f9ba3ee" if unit == "fahrenheit" else "Celsius range first, Fahrenheit in brackets"
            check("cloth %s, %s, all six bands: %s" % (resin, unit, label), not bad, bad)

        print("=== Cloth estimated cost ===")
        goto("clothcalc.html"); setv("length", "48"); setv("width", "24"); setv("resin-cost", "")
        a = text("[document.getElementById('estimated-cost').textContent, document.getElementById('clothEmailCost').textContent]")
        check("no resin cost: the cost shows a dash, and the email line reads 'Estimated Cost: —'", a == ["—", "Estimated Cost: —"], a)
        setv("resin-cost", "45.50")
        b = text("[document.getElementById('estimated-cost').textContent, document.getElementById('clothEmailCost').textContent]")
        check("a resin cost entered: the cost shows a dollar figure", b[0].startswith("$") and b[0] != "$0.00" and b[1] == "Estimated Cost: " + b[0], b)
        setv("resin-cost", "0")
        c = text("document.getElementById('estimated-cost').textContent")
        check("a resin cost of 0: the cost shows a dash", c == "—", c)
        errs = text("window.__errs")
        check("no page error on the cloth page", not errs, errs)

        print("=== MEKP Pro Quick Reference ===")
        goto("mekpcalc.html")
        items = text("Array.from(document.querySelectorAll('#helpContentPro li')).map(li => li.textContent.replace(/\\s+/g, ' ').trim())")
        check("Pro Quick Reference: no 'Standard ratio' line; Warm and Mild weather follow Hot weather; the rest unchanged", items == PRO_LIST, items)

        print("=== Estimate scope hint ===")
        goto("estimate.html")
        hints = text("Array.from(document.querySelectorAll('p.scope-hint.d-print-none')).map(p => p.textContent.trim())")
        check("estimate scope hint says 'Pro users'", SCOPE_HINT in hints and not any("Beta users" in h for h in hints), hints)

        print("=== Calculators page Awlgrip text ===")
        goto("calculators.html")
        card = text("Array.from(document.querySelectorAll('p')).map(p => p.textContent.replace(/\\s+/g, ' ').trim()).filter(t => t.includes('Awlgrip topcoats'))")
        ld = text("""Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map(s => s.textContent)
                     .join('\\n').match(/"description":\\s*"[^"]*Awlgrip topcoats[^"]*"/g)""")
        lds = [json.loads("{" + m + "}")["description"] for m in (ld or [])]
        check("calculators.html Awlgrip card text lists Awlcraft SE and Awlgrip HDT Clear", card == [AWLGRIP], card)
        check("calculators.html Awlgrip JSON-LD description matches the card", lds == [AWLGRIP], lds)

        # Every JSON-LD block as parsed by the page: an error string instead of an object means a block stopped parsing.
        LD_JS = """Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map(s => {
                     try { return JSON.parse(s.textContent); } catch (e) { return 'PARSE ERROR: ' + e.message; } })"""
        def ld_descriptions(node, out):
            if isinstance(node, dict):
                for k, v in node.items():
                    if k == "description" and isinstance(v, str): out.append(v)
                    else: ld_descriptions(v, out)
            elif isinstance(node, list):
                for v in node: ld_descriptions(v, out)
            return out

        print("=== Awlgrip product lists ===")
        goto("index.html")
        blurb = text("Array.from(document.querySelectorAll('.home-calc-row-blurb')).map(e => e.textContent.replace(/\\s+/g, ' ').trim()).filter(t => t.includes('Awlgrip topcoats'))")
        check("index.html Awlgrip blurb lists every product", blurb == [AWLGRIP], blurb)
        blocks = text(LD_JS)
        check("index.html: every JSON-LD block parses", blocks and not any(isinstance(b, str) for b in blocks), [b for b in blocks if isinstance(b, str)] or blocks)
        goto("awlgrip.html")
        meta = text("""['meta[name=description]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']
                       .map(q => { const m = document.querySelector(q); return m ? m.getAttribute('content') : null; })""")
        check("awlgrip.html meta description lists every product", meta[0] == AWL_DESC, meta[0])
        check("awlgrip.html og:description lists every product", meta[1] == AWL_OG, meta[1])
        check("awlgrip.html twitter:description lists every product", meta[2] == AWL_TW, meta[2])
        blocks = text(LD_JS)
        check("awlgrip.html: every JSON-LD block parses", blocks and not any(isinstance(b, str) for b in blocks), [b for b in blocks if isinstance(b, str)] or blocks)
        page_desc = [d for d in ld_descriptions([b for b in blocks if not isinstance(b, str)], []) if d.startswith("Calculate precise mix ratios for Awlgrip")]
        check("awlgrip.html JSON-LD description lists every product", page_desc == [AWL_DESC], page_desc)
    finally:
        br.close(); srv.shutdown()
    print("\n%d of %d checks passed" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
