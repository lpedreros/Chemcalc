"""Checks on the real testing/ pages in headless Chrome/Edge through their visible controls.

    cloth calculator opens in Imperial with 68 F, and Metric and back still convert
    "Last reviewed" text, <time datetime> and JSON-LD dateModified agree on the five calculator pages
    Alexseal reducer slider start values (six) and the reducer amounts they give
    MEKP: the drops note, and the guidance note under Key facts in all three copies
    cloth: the estimates note under the results
    Alexseal 501 brush/roll coverage is marked theoretical; 501 spray and the other products keep their text
    Awlgrip Topcoat shows the Pro-Cure accelerator (X-98 spray only, X-138 spray or brush); Awlcraft 2000/3000 unchanged;
        545, Awlcraft SE and HDT Clear never show one
    Related Products: no block when no links load; the block and the same links when data is present
    Awlgrip safety page has the main menu
    How We Compare names all six Awlgrip products
    About page says "safety references," and not "tutorials"
    MEKP volume field has min="0" and step="any"
    llms.txt names Awlgrip Topcoat for the Pro-Cure accelerator
    alexseal.html markup starts the reducer slider at 37.5
    Alexseal 501 spray shows the supplied-air line, with the product links loaded or not; 501 brush, 442 and 161 never do
    Awlgrip HDT Clear shows its supplied-air line, with the product links loaded or not; the other four products never do
    the printed sheet and the email copy carry the line for 501 spray and HDT Clear only (the email request is answered in the page)

    python tools/verify/batch_1212_check.py                 every section (exit code 0 only if every check passes)
    python tools/verify/batch_1212_check.py --only NAMES    only those sections (comma separated section names, as printed in the results)
    python tools/verify/batch_1212_check.py --dump          also print what the pages showed (JSON) after the results

Serves the site folder itself (CHEMCALC_SITE overrides it). Needs Chrome or Edge (CHEMCALC_BROWSER overrides the path).
Stdlib only. DevTools port 9374. Analytics hosts and Supabase are blocked and logCalculation is stubbed; nothing is
logged or sent. The Related Products check supplies its own affiliate data through the page's own affiliateLinksData / affiliateLinksReady hooks.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, re, sys, threading, time

import save_in_place_check as sip
from save_in_place_check import Browser, Site

sip.PORT = 9374

# Runs in every page before its own scripts: records page errors. The analytics logger is stubbed after load.
HOOK = r"""
(() => {
  window.__errs = [];
  window.__logged = [];
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
})();
"""
BLOCK = ["*supabase.co*", "*google-analytics*", "*analytics.google*", "*googletagmanager*", "*doubleclick*", "*googlesyndication*",
         "*facebook*", "*paypal*", "*ampproject*"]

results = []
def check(label, ok, detail=""):
    results.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + label + ((" -- " + str(detail)) if not ok and detail != "" else ""))

DUMP = {}
SECTIONS = []
def section(name):
    def deco(fn): SECTIONS.append((name, fn)); return fn
    return deco


class Page:
    """Thin wrapper over the shared headless-browser harness."""
    def __init__(self, br, base):
        self.br, self.base, self.first = br, base, True

    def go(self, path, wait=1.5):
        if self.first:
            self.br.open(self.base + path, HOOK); self.first = False
        else:
            self.br.ws.call("Page.navigate", {"url": self.base + path}); self.br.ws.wait_event("Page.loadEventFired"); time.sleep(wait + 1.0)
        self.br.ev("(() => { window.__logged = []; window.logCalculation = function (calc, inputs, results, printed) { window.__logged.push({ calc: calc, inputs: inputs, results: results, printed: !!printed }); }; return 1; })()")
        return self

    def ev(self, js): return self.br.ev(js)

    def setv(self, i, v, evs=("input", "change")):
        self.ev("(() => { const e = document.getElementById(%s); e.value = %s; %s return 1; })()" % (json.dumps(i), json.dumps(v),
                " ".join("e.dispatchEvent(new Event(%s, {bubbles: true}));" % json.dumps(t) for t in evs))); time.sleep(0.15)

    def click(self, sel):
        self.ev("(() => { const e = document.querySelector(%s); if (!e) throw new Error('no element ' + %s); e.click(); return 1; })()" % (json.dumps(sel), json.dumps(sel)))
        time.sleep(0.2)

    def text(self, i):
        return self.ev("(() => { const e = document.getElementById(%s); return e ? e.textContent.trim() : null; })()" % json.dumps(i))

    def errs(self): return self.ev("window.__errs.slice()")


CLOTH_FIRST = {"sys": "imperial", "units": "in", "unitsVis": ["in", "ft"], "costVis": ["gal", "lb"], "cost": "gal", "temp": "68", "tlabel": "°F",
               "tcheck": True, "resultUnits": ["gal", "qt", "floz"], "mat": ""}

@section("B1")
def b1(p):
    p.go("/clothcalc.html")
    st = p.ev("""(() => { const q = s => document.querySelector(s); const vis = sel => [...sel.options].filter(o => o.style.display !== 'none').map(o => o.value);
      return { pressed: [...document.querySelectorAll('.mp-unit-btn[data-system]')].map(b => b.dataset.system + ':' + b.getAttribute('aria-pressed')),
        sys: q('#result-system').value, units: q('#units').value, unitsVis: vis(q('#units')), costVis: vis(q('#resin-cost-unit')), cost: q('#resin-cost-unit').value,
        temp: q('#temperature').value, tlabel: q('#temp-unit-label').textContent, tcheck: q('#temp-unit-toggle').checked,
        tbtn: [...document.querySelectorAll('.mp-unit-btn[data-tempunit]')].map(b => b.dataset.tempunit + ':' + b.getAttribute('aria-pressed')),
        resultUnits: [...q('#result-volume-unit').options].map(o => o.value), mat: q('.material-type').value }; })()""")
    DUMP["B1 first load"] = st
    check("B1 first load: Imperial button pressed, Metric not", st["pressed"] == ["metric:false", "imperial:true"], st["pressed"])
    check("B1 first load: system, dimension unit and cost unit lists are Imperial",
          all(st[k] == CLOTH_FIRST[k] for k in ("sys", "units", "unitsVis", "costVis", "cost")), {k: st[k] for k in ("sys", "units", "unitsVis", "costVis", "cost")})
    check("B1 first load: result volume unit list is gal / qt / floz", st["resultUnits"] == CLOTH_FIRST["resultUnits"], st["resultUnits"])
    check("B1 first load: temperature is 68 in °F, the °F button pressed", st["temp"] == "68" and st["tlabel"] == "°F" and st["tcheck"] is True
          and st["tbtn"] == ["celsius:false", "fahrenheit:true"], {k: st[k] for k in ("temp", "tlabel", "tcheck", "tbtn")})
    check("B1 first load: the first layer starts with no mat picked", st["mat"] == CLOTH_FIRST["mat"], st["mat"])

    def res():
        return p.ev("""(() => { const t = id => { const e = document.getElementById(id); return e ? e.textContent.trim() : null; };
          return { vol: t('resin-volume'), weight: t('resin-weight'), work: t('working-time'), mekp: t('mekp-percentage'), ccs: t('mekp-ccs'),
                   drops: t('mekp-drops'), advisory: t('cloth-temp-advisory'), unit: document.getElementById('result-volume-unit').value }; })()""")
    p.setv("length", "100"); p.setv("width", "50"); p.setv("material-type-1", "csm_0.75"); p.setv("surface", "cured"); time.sleep(0.3)
    r = res(); DUMP["B1 first result 100 x 50 in"] = r
    # The values the page gives after clicking Imperial (same inputs); the 20 C = 68 F advice band and catalyst figures.
    check("B1 first result, 100 x 50 in: 0.532 gal, 4.883 lbs, 2.0% MEKP, ~30 minutes",
          r["vol"] == "0.532 gal (2013.45 mL)" and r["weight"] == "4.883 lbs" and r["mekp"] == "2.0%" and r["work"] == "~30 minutes", r)
    check("B1 first result: the 65-75 F advice band shows", r["advisory"].startswith("65–75°F"), r["advisory"])

    p.click('.mp-unit-btn[data-system="metric"]')
    m = p.ev("(() => ({ temp: document.getElementById('temperature').value, label: document.getElementById('temp-unit-label').textContent, units: document.getElementById('units').value, sys: document.getElementById('result-system').value, mat: document.querySelector('.material-type').value, advisory: document.getElementById('cloth-temp-advisory').textContent }))()")
    DUMP["B1 after Metric"] = m
    check("B1 Metric: 20.0 °C, cm, metric system, same advice band as today",
          m["temp"] == "20.0" and m["label"] == "°C" and m["units"] == "cm" and m["sys"] == "metric" and m["advisory"].startswith("18.3–23.9°C (65–75°F)"), m)
    p.click('.mp-unit-btn[data-system="imperial"]')
    b = p.ev("(() => ({ temp: document.getElementById('temperature').value, label: document.getElementById('temp-unit-label').textContent, units: document.getElementById('units').value }))()")
    check("B1 back to Imperial: 68 °F, as it stood, and inches", b["temp"] == "68" and b["label"] == "°F" and b["units"] == "in", b)
    check("B1 no page errors", p.errs() == [], p.errs())


DATES = {"awlgrip": ("2026-12-15", "December 15, 2026"), "alexseal": ("2026-12-12", "December 12, 2026"), "clothcalc": ("2026-12-30", "December 30, 2026"),
         "mekpcalc": ("2026-12-12", "December 12, 2026"), "epifanespoly": ("2026-12-13", "December 13, 2026")}

@section("B2")
def b2(p):
    for page, (iso, human) in DATES.items():
        p.go("/%s.html" % page)
        d = p.ev("""(() => { const t = document.querySelector('.calc-byline time'); const mods = []; let ok = true;
          document.querySelectorAll('script[type="application/ld+json"]').forEach(s => { try { const walk = x => { if (x && typeof x === 'object') { if (x.dateModified) mods.push(x.dateModified); Object.values(x).forEach(walk); } }; walk(JSON.parse(s.textContent)); } catch (e) { ok = false; } });
          return { datetime: t ? t.getAttribute('datetime') : null, text: t ? t.textContent : null, byline: (document.querySelector('.calc-byline') || {}).textContent || '', mods: mods, parses: ok }; })()""")
        DUMP["B2 " + page] = d
        check("B2 %s.html: datetime, visible text and dateModified all say %s" % (page, iso),
              d["datetime"] == iso and d["text"] == human and d["mods"] == [iso] and "Last reviewed" in d["byline"], d)
        check("B2 %s.html: every JSON-LD block still parses" % page, d["parses"] is True)


# (product, method): (start value, base 1 gal -> reducer gallons, reducer mL at 1 gal). 501/442: conv = 1 (spray) / 0.5 (501 brush); 161: 1/6.
B3_ROWS = [("501", "spray", 37.5, 0.750, 2839.06), ("501", "brush", 33.0, 0.495, 1873.78), ("442", "spray", 25.0, 0.500, 1892.71),
           ("442", "brush", 25.0, 0.500, 1892.71), ("161", "spray", 7.0, 0.08167, 309.14), ("161", "brush", 7.0, 0.08167, 309.14)]

def alex_run(p, prod, method, accel=False, area=None):
    p.setv("alexsealProduct", prod, ("change",))
    p.click('button.mp-unit-btn[data-appmethod="%s"]' % method)
    p.ev("(() => { const c = document.getElementById('acceleratorEnabled'); if (c.checked !== %s) c.click(); return 1; })()" % ("true" if accel else "false")); time.sleep(0.15)
    if area is None:
        p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1")
    else:
        p.setv("unitType", "squareFootage", ("change",)); p.setv("inputValue", str(area)); p.setv("resultUnit", "gallons", ("change",))
    time.sleep(0.25)
    return p.ev("""(() => { const t = id => { const e = document.getElementById(id); return e ? e.textContent.trim() : null; };
      return { slider: document.getElementById('reducerPercent').value, label: t('reducerPercentValue'), base: t('resultPaint'), conv: t('resultConverter'), red: t('resultReducer'),
               accel: document.getElementById('resultAcceleratorBox').style.display === 'none' ? null : t('resultAccelerator'), cov: t('resultCoverage'),
               min: document.getElementById('reducerPercent').min, max: document.getElementById('reducerPercent').max, step: document.getElementById('reducerPercent').step }; })()""")

def ml_in(s):
    m = re.search(r"([\d.,]+)\s*mL", s or ""); return float(m.group(1).replace(",", "")) if m else None

@section("B3")
def b3(p):
    p.go("/alexseal.html")
    first = p.ev("document.getElementById('reducerPercent').value + '|' + document.getElementById('reducerPercentValue').textContent")
    check("B3 page first opens (501 spray) on 37.5", first == "37.5|37.5", first)
    for prod, method, start, red_gal, red_ml in B3_ROWS:
        r = alex_run(p, prod, method)
        DUMP["B3 %s %s" % (prod, method)] = r
        check("B3 %s %s opens at %s" % (prod, method, start), float(r["slider"]) == start and float(r["label"]) == start, (r["slider"], r["label"]))
        got = ml_in(r["red"])
        check("B3 %s %s reducer at 1 gal base is %.5f gal (%.2f mL)" % (prod, method, red_gal, red_ml), got is not None and abs(got - red_ml) <= 0.02, r["red"])
    # min, max, step untouched
    want = {("501", "spray"): ("30", "37.5"), ("501", "brush"): ("16", "33"), ("442", "spray"): ("15", "25"), ("442", "brush"): ("15", "25"),
            ("161", "spray"): ("5", "25"), ("161", "brush"): ("5", "25")}
    bad = []
    for (prod, method), (mn, mx) in want.items():
        r = alex_run(p, prod, method)
        if (r["min"], r["max"], r["step"]) != (mn, mx, "0.5"): bad.append((prod, method, r["min"], r["max"], r["step"]))
    check("B3 min, max and step are unchanged for all six", not bad, bad)
    r = alex_run(p, "442", "spray", accel=True)
    DUMP["B3 442 spray accelerator"] = r
    check("B3 442 with Accelerator at 25: accelerator 946.35 mL (12.5% of base + converter), reducer 946.35 mL (the other 12.5%)",
          abs((ml_in(r["accel"]) or 0) - 946.35) <= 0.02 and abs((ml_in(r["red"]) or 0) - 946.35) <= 0.02, (r["accel"], r["red"]))
    check("B3 no page errors", p.errs() == [], p.errs())


DROPS_NOTE = "Drops assume about 0.05 mL per drop. Droppers vary, so measure in cc when you can."
GUIDANCE_NOTE = ("These temperature percentages are ChemCalc guidance from common shop practice, not a resin maker's figure. "
                 "Follow your resin's data sheet and never exceed 3%.")

@section("B4")
def b4(p):
    p.go("/mekpcalc.html")
    p.setv("resinVolume", "1"); time.sleep(0.4)
    d = p.ev("""(() => { const n = document.getElementById('mekpDropsNote'); const drops = document.getElementById('mekpHeroDrops');
      const hero = drops.closest('.mekp-result-primary');
      const kids = [...hero.children].map(e => e.id || e.className);
      return { note: n ? n.textContent.trim() : null, visible: !!(n && n.offsetParent), drops: drops.textContent.trim(),
               afterSub: n && n.previousElementSibling ? n.previousElementSibling.querySelector('#mekpHeroDrops') !== null : false, kids: kids }; })()""")
    DUMP["B4 drops"] = d
    check("B4 the drops note sits directly under the drops line and is visible once there is a result",
          d["note"] == DROPS_NOTE and d["visible"] and d["afterSub"], d)
    c = p.ev("""(() => { const out = {};
      const copies = { card: document.querySelector('#how-it-works'), guest: document.getElementById('helpContentGuest'), free: document.getElementById('helpContentFree') };
      for (const [k, root] of Object.entries(copies)) {
        const ul = [...root.querySelectorAll('ul')].find(u => /Hot weather/.test(u.textContent));
        const next = ul ? ul.nextElementSibling : null;
        out[k] = { found: !!ul, nextText: next ? next.textContent.trim() : null, nextTag: next ? next.tagName : null };
      }
      out.neverExceed = document.querySelectorAll('#how-it-works li, #helpContentGuest li, #helpContentFree li').length; return out; })()""")
    DUMP["B4 guidance copies"] = c
    for k in ("card", "guest", "free"):
        check("B4 %s: the guidance note is directly under the temperature list" % k, c[k]["found"] and c[k]["nextTag"] == "P" and c[k]["nextText"] == GUIDANCE_NOTE, c[k])
    check("B4 no page errors", p.errs() == [], p.errs())


CLOTH_NOTE = ("Cloth-to-resin ratios, resin weight and working time are typical shop figures and ChemCalc estimates, not a maker's numbers. "
              "Check your resin's data sheet for its own ratios and pot life. Board soak amounts are supplier figures at the high end; "
              "dry or rough boards can take more.")

@section("B5")
def b5(p):
    p.go("/clothcalc.html")
    p.setv("length", "100"); p.setv("width", "50"); p.setv("material-type-1", "csm_0.75"); p.setv("surface", "cured"); time.sleep(0.4)
    probe = """(() => { const n = document.getElementById('cloth-estimates-note'); if (!n) return null; const cs = getComputedStyle(n); const r = n.getBoundingClientRect();
      const anchors = ['cloth-resin-ratio', 'working-time'].map(id => document.getElementById(id).getBoundingClientRect().top);
      return { text: n.textContent.trim(), display: cs.display, visibility: cs.visibility, color: cs.color, height: Math.round(r.height), top: Math.round(r.top), anchorsTop: anchors.map(Math.round),
               inResults: !!n.closest('#results') }; })()"""
    s_ = p.ev(probe); DUMP["B5 screen"] = s_
    check("B5 screen: the note is there with the exact words, inside the results, and visible",
          s_ is not None and s_["text"] == CLOTH_NOTE and s_["inResults"] and s_["display"] != "none" and s_["visibility"] == "visible" and s_["height"] > 0, s_)
    check("B5 screen: it sits below the ratio and working-time figures", s_ is not None and s_["top"] > max(s_["anchorsTop"]), s_)
    # On paper the cloth page prints its letterhead (print-letterhead.js), not the on-screen panel: the note is checked on that sheet.
    p.br.ws.call("Emulation.setEmulatedMedia", {"media": "print"}); time.sleep(0.4)
    pr = p.ev("""(() => { const l = document.getElementById('printLetterhead'); const r = l ? l.getBoundingClientRect() : null;
      return { present: !!l, height: r ? Math.round(r.height) : 0, text: l ? l.innerText.replace(/\\s+/g, ' ') : '' }; })()""")
    p.br.ws.call("Emulation.setEmulatedMedia", {"media": ""}); time.sleep(0.2)
    DUMP["B5 print"] = pr
    check("B5 print: the printed sheet carries the same note, after the existing reference-only line",
          pr["present"] and pr["height"] > 0 and CLOTH_NOTE in pr["text"] and "Reference only" in pr["text"]
          and pr["text"].index("Reference only") < pr["text"].index(CLOTH_NOTE), pr)
    check("B5 no page errors", p.errs() == [], p.errs())


B6_THEORETICAL = "Factory Product Coverage Rate (theoretical; Alexseal prints no practical brush/roll figure): "
B6_TODAY = {("501", "spray"): "Factory Product Coverage Rate: 146 ft\u00b2/gal \u2022 Recommended coats: 2-3.",
            ("442", "spray"): "Factory Product Coverage Rate: 120 ft\u00b2/gal \u2022 Recommended coats: 2-3.",
            ("442", "brush"): "Factory Product Coverage Rate: 225 ft\u00b2/gal \u2022 Recommended coats: 2-3.",
            ("161", "spray"): "Factory Product Coverage Rate: 100 ft\u00b2/gal \u2022 Recommended application: 1 cross coat or 2 coats.",
            ("161", "brush"): "Factory Product Coverage Rate: 142 ft\u00b2/gal \u2022 Recommended application: 1 cross coat or 2 coats."}

@section("B6")
def b6(p):
    p.go("/alexseal.html")
    r = alex_run(p, "501", "brush", area=100); DUMP["B6 501 brush imperial"] = r
    check("B6 501 brush/roll, Imperial: marked theoretical, 244 ft\u00b2/gal, coats text kept",
          r["cov"] == B6_THEORETICAL + "244 ft\u00b2/gal \u2022 Recommended coats: 2-3.", r["cov"])
    p.click('button.mp-unit-btn[data-system="metric"]'); time.sleep(0.3)
    p.setv("unitType", "squareMeters", ("change",)); p.setv("inputValue", "10"); time.sleep(0.3)
    m = p.text("resultCoverage"); DUMP["B6 501 brush metric"] = m
    check("B6 501 brush/roll, Metric: same wording with the m\u00b2/L figure", m == B6_THEORETICAL + "6.0 m\u00b2/L \u2022 Recommended coats: 2-3.", m)
    p.click('button.mp-unit-btn[data-system="imperial"]'); time.sleep(0.3)
    for (prod, method), want in B6_TODAY.items():
        r = alex_run(p, prod, method, area=100)
        check("B6 %s %s keeps today's text" % (prod, method), r["cov"] == want, r["cov"])
    check("B6 no page errors", p.errs() == [], p.errs())


# Pro-Cure dose = (base + converter) x 0.001953125 (X-98) or 0.00390625 (X-138), shown in mL with 2 decimals. 1 gal base:
# Topcoat spray (base + converter = 2 gal) and roll/brush (1.5 gal); Awlcraft 2000/3000 at slider 25 (conv 0.5, so 1.5 gal).
B7_EXPECT = {("awlgrip", "spray", "x98"): "14.79 mL", ("awlgrip", "spray", "x138"): "29.57 mL", ("awlgrip", "roll", "x138"): "22.18 mL",
             ("awlcraft2000", "spray", "x98"): "11.09 mL", ("awlcraft2000", "spray", "x138"): "22.18 mL"}

def awl_acc(p, paint, method, accel=None):
    """Drive the Awlgrip page to 1 gal of base (volume mode) and read the accelerator controls and results."""
    p.setv("paintType", paint, ("change",))
    p.click('button.mp-unit-btn[data-appmethod="%s"]' % method)
    if accel: p.click('button.mp-unit-btn[data-accelerator="%s"]' % accel)
    p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1"); time.sleep(0.3)
    return p.ev("""(() => { const q = s => document.querySelector(s); const t = id => { const e = document.getElementById(id); return e ? e.textContent.trim() : null; };
      const vis = id => { const e = document.getElementById(id); return !!e && e.style.display !== 'none' && getComputedStyle(e).display !== 'none'; };
      const b98 = q('button[data-accelerator="x98"]'), b138 = q('button[data-accelerator="x138"]');
      return { row: vis('acceleratorTypeRow'), box: vis('resultAcceleratorBox'), value: t('resultAccelerator'), label: t('resultAcceleratorLabel'),
               email: vis('awlgripEmailAccelerator') ? t('awlgripEmailAccelerator') : null, select: document.getElementById('acceleratorType').value,
               b98: { disabled: b98.disabled, pressed: b98.getAttribute('aria-pressed') }, b138: { disabled: b138.disabled, pressed: b138.getAttribute('aria-pressed') },
               note: vis('acceleratorSprayOnlyNote') ? t('acceleratorSprayOnlyNote') : null, method: document.getElementById('methodType').value,
               slider: (document.getElementById('reducerPercent') || {}).value }; })()""")

@section("B7")
def b7(p):
    p.go("/awlgrip.html")
    for (paint, method, acc), want in B7_EXPECT.items():
        r = awl_acc(p, paint, method, acc); DUMP["B7 %s %s %s" % (paint, method, acc)] = r
        name = "Awlgrip Topcoat" if paint == "awlgrip" else "Awlcraft 2000/3000"
        check("B7 %s, %s, %s, 1 gal base: %s" % (name, method, acc.upper().replace("X", "X-"), want),
              r["row"] and r["box"] and r["value"] == want and r["select"] == acc, r)
        if paint == "awlcraft2000": check("B7 Awlcraft 2000/3000 slider is at 25 for that run", r["slider"] == "25", r["slider"])
    # Topcoat roll/brush: X-98 is not allowed
    r = awl_acc(p, "awlgrip", "spray", "x98"); r = awl_acc(p, "awlgrip", "roll")
    DUMP["B7 topcoat spray X-98 then roll"] = r
    check("B7 Topcoat: choosing Roll/Brush while X-98 is on switches to X-138 (22.18 mL), disables X-98 and shows the note",
          r["select"] == "x138" and r["value"] == "22.18 mL" and r["b98"]["disabled"] is True and r["b98"]["pressed"] == "false"
          and r["b138"]["pressed"] == "true" and r["note"] == "X-98 is for spray only.", r)
    p.ev("document.querySelector('button[data-accelerator=\"x98\"]').click(); 1"); time.sleep(0.2)
    still = p.ev("document.getElementById('acceleratorType').value")
    check("B7 Topcoat roll/brush: a click on the disabled X-98 button does nothing", still == "x138", still)
    r = awl_acc(p, "awlgrip", "spray"); DUMP["B7 topcoat back to spray"] = r
    check("B7 Topcoat: back to Spray re-enables X-98 and hides the note", r["b98"]["disabled"] is False and r["note"] is None and r["row"], r)
    r = awl_acc(p, "awlgrip", "spray", "x98")
    check("B7 Topcoat: X-98 can be chosen again on Spray (14.79 mL)", r["select"] == "x98" and r["value"] == "14.79 mL", r)
    # Email mirror and print sheet carry it for Topcoat
    em = r["email"]; check("B7 Topcoat: the hidden email line carries the accelerator", em == "Accelerator (Pro-Cure X-98): 14.79 mL", em)
    p.br.ws.call("Emulation.setEmulatedMedia", {"media": "print"}); time.sleep(0.4)
    pr = p.ev("(() => { const l = document.getElementById('printLetterhead'); return l ? l.innerText.replace(/\\s+/g, ' ') : ''; })()")
    p.br.ws.call("Emulation.setEmulatedMedia", {"media": ""}); time.sleep(0.2)
    DUMP["B7 print"] = pr
    check("B7 Topcoat: the print sheet lists the accelerator", "accelerator (pro-cure x-98)" in pr.lower() and "14.79 mL" in pr, pr)
    # Analytics payload
    p.ev("window.__logged.length = 0; 1")
    p.setv("inputValue", "2"); time.sleep(0.3)
    lg = p.ev("(() => { const l = window.__logged[window.__logged.length - 1]; return l ? { acc: l.results.accelerator, type: l.inputs.acceleratorType, calc: l.calc } : null; })()")
    DUMP["B7 analytics topcoat"] = lg
    check("B7 Topcoat: the analytics payload has an accelerator value in mL and inputs.acceleratorType x98",
          lg is not None and lg["acc"] is not None and lg["acc"]["unit"] and abs(lg["acc"]["value"] - 29.57) < 0.01 and lg["type"] == "x98", lg)
    # Products that never take one
    for paint in ("545primer", "awlcraftse", "awlgriphdtclear"):
        r = awl_acc(p, paint, "spray"); DUMP["B7 none " + paint] = r
        p.ev("window.__logged.length = 0; 1"); p.setv("inputValue", "3"); time.sleep(0.3)
        lg = p.ev("(() => { const l = window.__logged[window.__logged.length - 1]; return l ? { acc: l.results.accelerator } : null; })()")
        check("B7 %s: no accelerator row, no result box, no email line, analytics accelerator null" % paint,
              not r["row"] and not r["box"] and r["email"] is None and lg is not None and lg["acc"] is None, (r, lg))
    # Copy: JSON-LD parses; the page has no Awlcraft-only wording
    c = p.ev("""(() => { let ok = true; document.querySelectorAll('script[type="application/ld+json"]').forEach(s => { try { JSON.parse(s.textContent); } catch (e) { ok = false; } });
      const html = document.documentElement.outerHTML; return { parses: ok, only: /Accelerator, Awlcraft 2000\\/3000 only/.test(html), named: (html.match(/Awlgrip Topcoat adds the accelerator choice too/g) || []).length,
        ld: /Awlgrip Topcoat adds the accelerator choice too/.test([...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent).join(' ')) }; })()""")
    DUMP["B7 copy"] = c
    check("B7 copy: JSON-LD parses, names Awlgrip Topcoat, and no copy still says Awlcraft 2000/3000 only", c["parses"] and c["ld"] and c["named"] >= 4 and not c["only"], c)
    check("B7 no page errors", p.errs() == [], p.errs())


# Product links the pages ask for (a mix of keys that are Your Materials / bucket / fallback on at least one page); the tags make the sections differ.
B8_DATA = {
    "mekp_catalyst_8oz_236cc": ["mekp"], "latex_gloves": ["ppe", "universal"], "mixing_sticks_reusable": ["mixing", "universal"],
    "disposable_paper_cups_125pack": ["mixing", "universal"], "blue_tape_1inch_6pack": ["masking", "universal"], "chip_brushes_2inch_36pack": ["brush"],
    "foam_rollers_6inch_20pack": ["roll"], "denatured_alcohol_1gallon": ["universal"], "rags": ["universal"],
    "3m_full_face_respirator_large_model_ultimate_fx_ff402_filter_kit_linked_below": ["ppe"],
    "3m_full_face_respirator_medium_model_6800_filter_kit_linked_below": ["ppe"], "alexseal_501_base": ["spray"],
}

def b8_drive(p, page):
    """Open the page with Supabase blocked and enter a valid amount, so a result (and so the Related Products block) can show."""
    p.go("/%s.html" % page)
    if page == "mekpcalc": p.setv("resinVolume", "1")
    elif page == "clothcalc": p.setv("length", "100"); p.setv("width", "50"); p.setv("material-type-1", "csm_0.75"); p.setv("surface", "cured")
    elif page == "awlgrip": p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1")
    elif page == "alexseal": p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1")
    elif page == "epifanespoly": p.setv("totalVolume", "1")
    time.sleep(0.5)

B8_STATE = """(() => { const c = document.getElementById('affiliateLinksContainer'); const l = document.getElementById('affiliateLinksList');
  const rows = [...l.children].flatMap(li => ['H:' + li.querySelector('.mp-affiliate-section-name').textContent,
    ...[...li.querySelectorAll('.mp-affiliate-sublist li')].map(item => item.querySelector('a') ? 'L:' + item.querySelector('a').textContent : '(no link) ' + item.textContent)]);
  return { shown: !!c && getComputedStyle(c).display !== 'none' && c.offsetHeight > 0, height: c ? c.offsetHeight : -1, rows: rows, text: c ? c.innerText : '' }; })()"""

@section("B8")
def b8(p):
    for page in ("mekpcalc", "clothcalc", "awlgrip", "alexseal", "epifanespoly"):
        b8_drive(p, page)
        e = p.ev("(() => ({ keys: Object.keys(affiliateLinksData).length }))()"); st = p.ev(B8_STATE)
        DUMP["B8 %s empty" % page] = {"data": e, "state": st}
        check("B8 %s, no affiliate data: no Related Products block at all (no headings, no empty-list text)" % page,
              e["keys"] == 0 and st["shown"] is False and st["rows"] == [], (e, st))
        check("B8 %s, no affiliate data: no 'No specific products found' text anywhere" % page,
              p.ev("document.body.innerText.indexOf('No specific products found') === -1") is True)
        # data arrives later: the block renders and shows
        p.ev("(() => { const d = %s; Object.keys(d).forEach(k => { affiliateLinksData[k] = { id: k, name: 'Link ' + k, url: 'https://example.invalid/' + k, tags: d[k], grit: null }; }); window.dispatchEvent(new CustomEvent('affiliateLinksReady', { detail: { count: Object.keys(d).length } })); return 1; })()" % json.dumps(B8_DATA))
        time.sleep(0.5)
        st = p.ev(B8_STATE); DUMP["B8 %s with data" % page] = st
        links = [r for r in st["rows"] if r.startswith("L:")]
        # every section heading is followed by a real link; no row is a link-less placeholder
        ok_struct = bool(st["rows"]) and all(
            not r.startswith("H:") or (i + 1 < len(st["rows"]) and st["rows"][i + 1].startswith("L:") and "(no link)" not in st["rows"][i + 1]) for i, r in enumerate(st["rows"]))
        check("B8 %s, data present: the block shows with links, every heading has a link under it" % page, st["shown"] and len(links) >= 1 and ok_struct, st)
    check("B8 no page errors", p.errs() == [], p.errs())


B9_NAV = r"""(() => { const h = document.querySelector('header.site-header-dark'); const nav = document.getElementById('mainNav');
  return { header: !!h, headerHeight: h ? Math.round(h.getBoundingClientRect().height) : 0, nav: !!nav, brand: h ? !!h.querySelector('a.site-brand[href="/index.html"]') : false,
           links: nav ? [...nav.querySelectorAll('a')].map(a => a.getAttribute('href')) : [], current: nav ? [...nav.querySelectorAll('a[aria-current]')].map(a => a.getAttribute('href')) : [],
           toggle: !!document.getElementById('menuToggle'), navMarkers: (document.documentElement.outerHTML.match(/BeginLibraryItem "\/Library\/nav\.lbi"/g) || []).length }; })()"""

@section("B9")
def b9(p):
    out = {}
    for page in ("mekp-safety", "awlgrip-safety"):
        p.go("/%s.html" % page); out[page] = p.ev(B9_NAV)
    DUMP["B9"] = out
    a, m = out["awlgrip-safety"], out["mekp-safety"]
    check("B9 Awlgrip safety page has the site header and main menu (brand link, menu, menu button)", a["header"] and a["headerHeight"] > 0 and a["nav"] and a["brand"] and a["toggle"] and len(a["links"]) >= 7, a)
    check("B9 its menu links are exactly the MEKP safety page's menu links", a["links"] == m["links"] and len(a["links"]) > 0, (a["links"], m["links"]))
    check("B9 current-page marking matches the MEKP safety page (neither safety page is a menu item, so none is marked)", a["current"] == m["current"] == [], (a["current"], m["current"]))
    p.go("/calculators.html")
    c = p.ev("[...document.querySelectorAll('#mainNav a[aria-current]')].map(a => a.getAttribute('href'))")
    check("B9 the shared marking still works where the page is in the menu (calculators.html marks /calculators.html)", c == ["/calculators.html"], c)
    check("B9 exactly one nav library marker pair on the page", a["navMarkers"] == 1, a["navMarkers"])
    check("B9 no page errors", p.errs() == [], p.errs())


B10_NEW = "6 Awlgrip products \u2014 Topcoat, Awlcraft 2000, Awlcraft 3000, 545 Epoxy Primer, Awlcraft SE, HDT Clear"
B10_OLD = "Topcoat, Awlcraft 2000/3000, 545 Epoxy Primer"

@section("B10")
def b10(p):
    p.go("/compare.html")
    d = p.br.ev("""(async () => { const raw = await (await fetch('/compare.html', { cache: 'no-store' })).text(); const js = await (await fetch('/compare.js', { cache: 'no-store' })).text();
      const sec = document.getElementById('awlgrip'); const rows = sec ? [...sec.querySelectorAll('.cmp-list-row')].map(r => r.textContent) : [];
      return { rawHas: raw.includes(%s), rawOld: raw.includes(%s), jsHas: js.includes(%s), jsOld: js.includes(%s), row: rows.find(t => t.indexOf('Products covered') === 0) || null }; })()""" %
         (json.dumps(B10_NEW), json.dumps(B10_OLD), json.dumps(B10_NEW), json.dumps(B10_OLD)), wait=True)
    DUMP["B10"] = d
    check("B10 the page's static HTML and compare.js both carry the six-name line, and neither the old five-name line", d["rawHas"] and d["jsHas"] and not d["rawOld"] and not d["jsOld"], d)
    check("B10 the shown 'Products covered' row names six products: Topcoat, Awlcraft 2000, Awlcraft 3000, 545 Epoxy Primer, Awlcraft SE, HDT Clear",
          d["row"] is not None and d["row"].endswith(B10_NEW) and d["row"].count(",") == 5, d["row"])
    check("B10 no page errors", p.errs() == [], p.errs())


@section("B11")
def b11(p):
    p.go("/about.html")
    # The page's own source (not scripts it loads, such as the chat widget) and what a visitor sees.
    d = p.br.ev("""(async () => { const raw = await (await fetch('/about.html', { cache: 'no-store' })).text(); const body = document.body.innerText;
      return { phrase: body.includes('I provide advanced chemical calculators, safety references, and personalized training sessions'),
               sourceTutorial: /tutorial/i.test(raw), visibleTutorial: /tutorial/i.test(body) }; })()""", wait=True)
    DUMP["B11"] = d
    check("B11 About page reads 'calculators, safety references, and personalized training sessions'", d["phrase"], d)
    check("B11 the word 'tutorial' is nowhere in the page's source (copy, meta descriptions, JSON-LD) or in what a visitor sees", not d["sourceTutorial"] and not d["visibleTutorial"], d)
    check("B11 no page errors", p.errs() == [], p.errs())


@section("B12")
def b12(p):
    p.go("/mekpcalc.html")
    d = p.ev("(() => { const e = document.getElementById('resinVolume'); const t = document.getElementById('ambientTemp') || document.getElementById('temperature'); return { min: e.getAttribute('min'), step: e.getAttribute('step'), type: e.type, tempMin: t ? t.getAttribute('min') : 'none' }; })()")
    DUMP["B12"] = d
    check('B12 the resin volume field has min="0" and step="any"', d["min"] == "0" and d["step"] == "any", d)
    check("B12 the temperature field is unchanged (no min)", d["tempMin"] in (None, "none"), d)
    # the page still shows no result for 0, and the field refuses a negative from the stepper / validity check
    p.setv("resinVolume", "-5"); time.sleep(0.3)
    v = p.ev("(() => { const e = document.getElementById('resinVolume'); return { valid: e.validity.valid, underflow: e.validity.rangeUnderflow, hero: document.getElementById('mekpHeroValue').textContent.trim() }; })()")
    check("B12 a negative volume is flagged invalid by the field and gives no result", v["valid"] is False and v["underflow"] is True and v["hero"] == "\u2014", v)
    p.setv("resinVolume", "1.5"); time.sleep(0.3)
    v = p.ev("(() => { const e = document.getElementById('resinVolume'); return { valid: e.validity.valid, hero: document.getElementById('mekpHeroValue').textContent.trim() }; })()")
    check("B12 a decimal volume such as 1.5 is still valid and gives a result", v["valid"] is True and v["hero"] != "\u2014", v)
    check("B12 no page errors", p.errs() == [], p.errs())


@section("F1")
def f1(p):
    p.go("/index.html")
    t = p.br.ev("""(async () => { const raw = await (await fetch('/llms.txt', { cache: 'no-store' })).text(); return raw; })()""", wait=True)
    line = next((l for l in t.splitlines() if "Awlgrip Coatings Calculator" in l), "")
    DUMP["F1"] = line
    check("F1 llms.txt names Awlgrip Topcoat for the Pro-Cure accelerator, with X-98 spray only",
          line.endswith("Pro-Cure X-98/X-138 accelerator dosing for Awlgrip Topcoat and Awlcraft 2000/3000 (X-98 is spray only)."), line[-160:])
    check("F1 the old Awlcraft-only accelerator sentence is gone", "accelerator dosing for Awlcraft 2000/3000." not in t, None)


@section("F2")
def f2(p):
    p.go("/alexseal.html")
    d = p.br.ev("""(async () => { const raw = await (await fetch('/alexseal.html', { cache: 'no-store' })).text();
      const doc = new DOMParser().parseFromString(raw, 'text/html'); const s = doc.getElementById('reducerPercent'); const l = doc.getElementById('reducerPercentValue');
      return { markupValue: s ? s.getAttribute('value') : null, markupLabel: l ? l.textContent.trim() : null,
               liveValue: document.getElementById('reducerPercent').value, liveLabel: document.getElementById('reducerPercentValue').textContent.trim() }; })()""", wait=True)
    DUMP["F2"] = d
    check("F2 alexseal.html markup starts the slider and its label at 37.5", d["markupValue"] == "37.5" and d["markupLabel"] == "37.5", d)
    check("F2 the live page also starts at 37.5 (script and markup agree)", d["liveValue"] == "37.5" and d["liveLabel"] == "37.5", d)
    check("F2 no page errors", p.errs() == [], p.errs())


AIR_LINE = "Alexseal's data sheets call for a supplied-air respirator for spraying 501."
AIR_KEY = "3m_full_face_respirator_large_model_ultimate_fx_ff402_filter_kit_linked_below"
AIR_URL = "https://example.invalid/respirator"
AIR_STATE = """(() => { const line = document.getElementById('alexsealSuppliedAir'); const link = document.querySelector('#affiliateLinksList a[href="%s"]');
  const seen = !!line && line.getClientRects().length > 0;
  const list = document.getElementById('affiliateLinksList'), block = document.getElementById('affiliateLinksContainer');
  const above = seen && !list.contains(line) && !!(line.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING);
  const closed = [...list.querySelectorAll('.mp-affiliate-toggle')].every(b => b.getAttribute('aria-expanded') === 'false');
  return { line: seen ? line.textContent.trim() : null, above: above, closed: closed,
           linkText: link ? link.textContent : null, result: document.getElementById('resultPaint').textContent.trim() }; })()""" % AIR_URL


def air_pick(p, prod, method):
    """Change only the product and the method; the amount already typed stays."""
    p.setv("alexsealProduct", prod, ("change",))
    p.click('button.mp-unit-btn[data-appmethod="%s"]' % method)
    return p.ev(AIR_STATE)


@section("AIR")
def air(p):
    p.go("/alexseal.html")
    p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1"); time.sleep(0.3)
    combos = (("501", "spray"), ("501", "brush"), ("442", "spray"), ("161", "spray"), ("501", "spray"))
    for prod, method in combos:
        st = air_pick(p, prod, method)
        want = AIR_LINE if (prod, method) == ("501", "spray") else None
        check("AIR no product links, %s %s result: the supplied-air line %s" % (prod, method, "shows" if want else "does not show"),
              st["result"] != "\u2014" and st["line"] == want and st["linkText"] is None, st)
    p.setv("inputValue", ""); time.sleep(0.2); st = p.ev(AIR_STATE)
    check("AIR no product links, amount cleared: no result and no line", st["result"] == "\u2014" and st["line"] is None, st)
    # the links arrive (the page's own hooks), before any amount is typed again
    p.ev("(() => { const d = { latex_gloves: 'Gloves', '%s': 'Respirator' }; Object.keys(d).forEach(k => { affiliateLinksData[k] = { id: k, name: d[k], url: k === 'latex_gloves' ? 'https://example.invalid/gloves' : '%s', tags: [] }; }); window.dispatchEvent(new CustomEvent('affiliateLinksReady')); return 1; })()" % (AIR_KEY, AIR_URL))
    time.sleep(0.3); st = p.ev(AIR_STATE)
    check("AIR links arrive with no result: the line stands above the closed sections for 501 spray", st["line"] == AIR_LINE and st["above"] and st["closed"], st)
    p.setv("inputValue", "1"); time.sleep(0.3)
    for prod, method in combos:
        st = air_pick(p, prod, method)
        spray501 = (prod, method) == ("501", "spray")
        check("AIR product links loaded, %s %s result: %s" % (prod, method, "the line shows above the closed sections and the respirator link text is unchanged" if spray501 else "no supplied-air line"),
              (st["line"] == AIR_LINE and st["above"] and st["closed"] and st["linkText"] == "Respirator") if spray501 else st["line"] is None, st)
    check("AIR no page errors", p.errs() == [], p.errs())


HDT_LINE = "Awlgrip's data sheet calls for a supplied-air respirator for spraying HDT Clear."
LINES = {"awlgrip": ("awlgripSuppliedAir", HDT_LINE), "alexseal": ("alexsealSuppliedAir", AIR_LINE)}
AWL_PRODUCTS = ("awlgriphdtclear", "awlgrip", "awlcraft2000", "545primer", "awlcraftse", "awlgriphdtclear")


def inject_links(p):
    """The page's own hooks, with a gloves row and a respirator row."""
    p.ev("(() => { const d = { latex_gloves: 'Gloves', '%s': 'Respirator' }; Object.keys(d).forEach(k => { affiliateLinksData[k] = { id: k, name: d[k], url: k === 'latex_gloves' ? 'https://example.invalid/gloves' : '%s', tags: [] }; }); window.dispatchEvent(new CustomEvent('affiliateLinksReady')); return 1; })()" % (AIR_KEY, AIR_URL))
    time.sleep(0.3)


def awl_state(p):
    return p.ev(AIR_STATE.replace("alexsealSuppliedAir", "awlgripSuppliedAir"))


def awl_pick(p, paint):
    """Change only the product; the amount already typed stays."""
    p.setv("paintType", paint, ("change",))
    return awl_state(p)


@section("HDT")
def hdt(p):
    p.go("/awlgrip.html")
    p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1"); time.sleep(0.3)
    for paint in AWL_PRODUCTS:
        st = awl_pick(p, paint)
        want = HDT_LINE if paint == "awlgriphdtclear" else None
        check("HDT no product links, %s result: the supplied-air line %s" % (paint, "shows" if want else "does not show"),
              st["result"] != "\u2014" and st["line"] == want and st["linkText"] is None, st)
    p.setv("inputValue", ""); time.sleep(0.2); st = awl_state(p)
    check("HDT no product links, amount cleared: no result and no line", st["result"] == "\u2014" and st["line"] is None, st)
    inject_links(p); st = awl_state(p)
    check("HDT links arrive with no result: the line stands above the closed sections for HDT Clear", st["line"] == HDT_LINE and st["above"] and st["closed"], st)
    p.setv("inputValue", "1"); time.sleep(0.3)
    for paint in AWL_PRODUCTS:
        st = awl_pick(p, paint)
        hdt_clear = paint == "awlgriphdtclear"
        check("HDT product links loaded, %s result: %s" % (paint, "the line shows above the closed sections and the respirator link text is unchanged" if hdt_clear else "the respirator link is there with no supplied-air line"),
              (st["line"] == HDT_LINE and st["above"] and st["closed"] and st["linkText"] == "Respirator") if hdt_clear else (st["line"] is None and st["linkText"] == "Respirator"), st)
    check("HDT no page errors", p.errs() == [], p.errs())


# Signs the page in as a made-up visitor and answers the send-results request inside the page, keeping its body.
SEND_STUB = """(() => { window.__sent = [];
  window.getAuthState = () => ({ user: { id: 'check', email: 'check@example.invalid' } });
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => { if (String(input && input.url || input).includes('/functions/v1/send-results')) { window.__sent.push(init && init.body);
      return Promise.resolve(new Response('{"success":true}', { status: 200, headers: { 'Content-Type': 'application/json' } })); }
    return real(input, init); };
  window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: { user: window.getAuthState().user, profile: null } })); return 1; })()"""


def sent_and_sheet(p):
    """(the email's resultsHtml, the printed sheet's safety line as the print layout draws it)."""
    p.ev("window.__sent.length = 0; 1")
    p.click("#btnEmailResults"); time.sleep(0.6)
    body = p.ev("window.__sent[0] || null")
    p.br.ws.call("Emulation.setEmulatedMedia", {"media": "print"})
    sheet = p.ev("(() => [...document.querySelectorAll('#printLetterhead .print-lh-safety')].filter(e => e.getClientRects().length).map(e => e.textContent.trim()))()")
    p.br.ws.call("Emulation.setEmulatedMedia", {"media": ""})
    return (json.loads(body)["resultsHtml"] if body else None), sheet


@section("SEND")
def send(p):
    cases = {"alexseal": [("501", "spray", True), ("501", "brush", False), ("442", "spray", False), ("161", "spray", False), ("501", "spray", True)],
             "awlgrip": [("awlgriphdtclear", None, True), ("awlgrip", None, False), ("awlcraft2000", None, False), ("545primer", None, False), ("awlcraftse", None, False), ("awlgriphdtclear", None, True)]}
    for page, rows in cases.items():
        line = LINES[page][1]
        p.go("/%s.html" % page)
        p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1"); time.sleep(0.3)
        p.ev(SEND_STUB); time.sleep(0.3)
        for links in (False, True):
            if links:
                inject_links(p)
            for prod, method, wanted in (rows if not links else rows[-2:]):
                if method:
                    air_pick(p, prod, method)
                else:
                    awl_pick(p, prod)
                html, sheet = sent_and_sheet(p)
                label = "SEND %s, product links %s" % (" ".join(x for x in (page, prod, method) if x), "loaded" if links else "not loaded")
                check(label + ": the email copy %s" % ("carries the line once" if wanted else "has no supplied-air line"),
                      html is not None and len(html) <= 3000 and html.count(line) == (1 if wanted else 0) and ("supplied-air" in html) is wanted, html)
                check(label + ": the printed sheet %s" % ("carries the line" if wanted else "has no supplied-air line"), sheet == ([line] if wanted else []), sheet)
        check("SEND %s no page errors" % page, p.errs() == [], p.errs())


def main():
    dump = "--dump" in sys.argv
    only = None
    for i, a in enumerate(sys.argv):
        if a == "--only" and i + 1 < len(sys.argv): only = set(sys.argv[i + 1].split(","))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    br = Browser(width=1280, height=1000)
    br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
    try:
        p = Page(br, base)
        for name, fn in SECTIONS:
            if only and name not in only: continue
            print("=== " + name)
            try: fn(p)
            except Exception as e: check(name + " ran without an exception", False, repr(e)[:300])
    finally:
        br.close(); srv.shutdown()
    if dump:
        print(json.dumps(DUMP, indent=1, ensure_ascii=False))
    ok = sum(results); print("\n%d of %d checks passed" % (ok, len(results)))
    return 0 if ok == len(results) or dump else 1


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    sys.exit(main())
