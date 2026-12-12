"""Awlgrip Topcoat reducer basis, checked on the real testing/awlgrip.html in headless Chrome/Edge through its visible controls.

Awlgrip Topcoat applies its reducer percent (25% spray, 20% roll/brush) to base + converter, held in awlgripscript.js as a
fraction of base. This check asserts the six Topcoat rows (volume 1 gal base; area 100 ft2 at waste 0 and at the default
waste, spray and roll/brush) and the fixed regression values for 545 Epoxy Primer, Awlcraft 2000/3000 (slider 25),
Awlcraft SE and Awlgrip HDT Clear, which must not move.

    python tools/verify/awlgrip_reducer_check.py          all cases (exit code 0 only if every case passes)
    python tools/verify/awlgrip_reducer_check.py --dump   print the measured values as JSON, assert nothing

Values are read from the page's own result boxes: the volume shown in gallons (2 decimals) and the millilitre figure beside
it (imperial results), from which the raw gallons come (mL / 3785.41, the page's own constant), good to well inside the
0.00001 gal tolerance. Stdlib only. Needs Chrome or Edge (CHEMCALC_BROWSER overrides the path). Serves the site folder itself
(CHEMCALC_SITE overrides it, for example a freeze.py copy). DevTools port 9373 (every other script in tools/verify uses
9372), but run one browser test at a time anyway. Analytics hosts and Supabase are blocked, so nothing is logged or sent.
"""
import http.server, json, re, sys, threading, time

import save_in_place_check as sip
from save_in_place_check import Browser, Site

sip.PORT = 9373   # Browser reads this module global when it starts, so this script never shares 9372

HOOK = r"""
(() => {
  window.__errs = [];
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
})();
"""
BLOCK = ["*supabase.co*", "*google-analytics*", "*analytics.google*", "*googletagmanager*", "*doubleclick*", "*facebook*", "*paypal*"]
ML_PER_GAL = 3785.41   # convert(gallons -> ccs) in awlgripscript.js
TOL = 0.00001          # gallons

# (label, paintType, method, mode, waste) -- mode "vol": 1 gal of base typed in; "area": 100 ft2, waste 0 or "default".
RUNS = [
    ("vol 1 gal, spray",             "awlgrip", "spray", "vol", None),
    ("vol 1 gal, roll/brush",        "awlgrip", "roll",  "vol", None),
    ("area 100 ft2 waste 0, spray",  "awlgrip", "spray", "area", 0),
    ("area 100 ft2 waste 0, roll",   "awlgrip", "roll",  "area", 0),
    ("area 100 ft2 default waste, spray (25%)", "awlgrip", "spray", "area", "default"),
    ("area 100 ft2 default waste, roll (15%)",  "awlgrip", "roll",  "area", "default"),
]
# Regression products: the two runs each (vol 1 gal base; area 100 ft2 waste 0).
REG_PRODUCTS = [("545primer", "spray"), ("545primer", "roll"), ("awlcraft2000", "spray"), ("awlcraftse", "spray"), ("awlgriphdtclear", "spray")]

# Awlgrip Topcoat after the change: gallons base / converter / reducer, and the reducer in mL for the two volume rows.
EXPECTED = {
    "vol 1 gal, spray":                         (1.00000, 1.00000, 0.50000),
    "vol 1 gal, roll/brush":                    (1.00000, 0.50000, 0.30000),
    "area 100 ft2 waste 0, spray":              (0.18408, 0.18408, 0.09204),
    "area 100 ft2 waste 0, roll":               (0.13637, 0.06818, 0.04091),
    "area 100 ft2 default waste, spray (25%)":  (0.23010, 0.23010, 0.11505),
    "area 100 ft2 default waste, roll (15%)":   (0.15682, 0.07841, 0.04705),
}
EXPECTED_RED_ML = {"vol 1 gal, spray": 1892.705, "vol 1 gal, roll/brush": 1135.623}

# Fixed numbers captured from the page before the change: the base / converter / reducer millilitre figures it shows (exact match).
REGRESSION = {
    "545primer spray | vol 1 gal":           (3785.41, 3785.41, 946.35),
    "545primer spray | area 100 ft2 waste 0": (1067.97, 1067.97, 266.99),
    "545primer roll | vol 1 gal":            (3785.41, 3785.41, 378.54),
    "545primer roll | area 100 ft2 waste 0": (1144.25, 1144.25, 114.43),
    "awlcraft2000 spray | vol 1 gal":        (3785.41, 1892.70, 1419.53),
    "awlcraft2000 spray | area 100 ft2 waste 0": (1043.96, 521.98, 391.49),
    "awlcraftse spray | vol 1 gal":          (3785.41, 567.81, 1892.70),
    "awlcraftse spray | area 100 ft2 waste 0": (568.78, 85.32, 284.39),
    "awlgriphdtclear spray | vol 1 gal":     (3785.41, 3785.41, 946.35),
    "awlgriphdtclear spray | area 100 ft2 waste 0": (625.66, 625.66, 156.42),
}

results = []
def check(label, ok, detail=""):
    results.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + label + ((" -- " + str(detail)) if not ok and detail != "" else ""))


def main():
    dump = "--dump" in sys.argv
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    br = Browser(width=1280, height=1000)
    br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
    try:
        br.open(base + "/awlgrip.html", HOOK)

        def ev(js): return br.ev(js)
        def setv(i, v, evs=("input", "change")):
            ev("(() => { const e = document.getElementById(%s); e.value = %s; %s return 1; })()" % (json.dumps(i), json.dumps(v),
               " ".join("e.dispatchEvent(new Event(%s, {bubbles: true}));" % json.dumps(t) for t in evs))); time.sleep(0.15)

        def read_box(box):
            # main text node + the mL note span ("(946.35 mL)")
            return ev("""(() => { const e = document.getElementById(%s); const s = e.querySelector('.mp-compare-value-sub');
              return { main: e.firstChild ? e.firstChild.textContent : '', ml: s ? s.textContent : '' }; })()""" % json.dumps(box))

        def run(paint, method, mode, waste):
            setv("paintType", paint, ("change",))
            ev("document.querySelector('button.mp-unit-btn[data-appmethod=\"%s\"]').click(); 1" % method); time.sleep(0.15)
            if mode == "vol":
                setv("unitType", "gallons", ("change",)); setv("inputValue", "1")
            else:
                setv("unitType", "squareFootage", ("change",)); setv("inputValue", "100")
                setv("resultUnit", "gallons", ("change",))
                if waste != "default": setv("wastePercent", str(waste))
            time.sleep(0.2)
            out = {}
            for key, box in (("base", "resultPaint"), ("conv", "resultConverter"), ("red", "resultReducer")):
                b = read_box(box)
                m = re.search(r"([\d.]+) mL", b["ml"])
                out[key] = {"shown": (b["main"] + b["ml"]).strip(), "ml": float(m.group(1)) if m else None,
                            "gal": float(m.group(1)) / ML_PER_GAL if m else None}
            out["waste_field"] = ev("document.getElementById('wastePercent').value")
            out["active_method"] = ev("document.getElementById('methodType').value")
            out["paint"] = ev("document.getElementById('paintType').value")
            return out

        measured = {}
        for label, paint, method, mode, waste in RUNS:
            measured["awlgrip | " + label] = run(paint, method, mode, waste)
        for paint, method in REG_PRODUCTS:
            for label, mode, waste in (("vol 1 gal", "vol", None), ("area 100 ft2 waste 0", "area", 0)):
                measured["%s %s | %s" % (paint, method, label)] = run(paint, method, mode, waste)

        if dump:
            slim = {k: {"base": v["base"]["gal"], "conv": v["conv"]["gal"], "red": v["red"]["gal"], "red_ml": v["red"]["ml"],
                        "shown": [v["base"]["shown"], v["conv"]["shown"], v["red"]["shown"]], "waste_field": v["waste_field"],
                        "method": v["active_method"], "paint": v["paint"]} for k, v in measured.items()}
            print(json.dumps(slim, indent=1, ensure_ascii=False))
            return 0

        print("=== Awlgrip Topcoat: reducer on base + converter ===")
        for label, *_ in RUNS:
            m = measured["awlgrip | " + label]; exp = EXPECTED[label]
            got = (m["base"]["gal"], m["conv"]["gal"], m["red"]["gal"])
            ok = all(g is not None and abs(g - e) <= TOL for g, e in zip(got, exp))
            check("Topcoat %s: base / converter / reducer = %s gal" % (label, " / ".join("%.5f" % e for e in exp)), ok,
                  "page gave " + " / ".join("None" if g is None else "%.5f" % g for g in got) + "; shown " + str([m[k]["shown"] for k in ("base", "conv", "red")]))
            if label in EXPECTED_RED_ML:
                check("Topcoat %s: reducer reads %s mL" % (label, EXPECTED_RED_ML[label]), m["red"]["ml"] is not None and abs(m["red"]["ml"] - EXPECTED_RED_ML[label]) <= 0.01,
                      m["red"]["shown"])
            if label.startswith("area") and label.find("default") > 0:
                want = "25" if "spray" in label else "15"
                check("Topcoat %s: waste field is at its default (%s)" % (label, want), m["waste_field"] == want, m["waste_field"])
            check("Topcoat %s: the page is on the intended product and method" % label,
                  m["paint"] == "awlgrip" and m["active_method"] == ("spray" if "spray" in label else "roll"), (m["paint"], m["active_method"]))

        print("=== Regression: 545 Primer, Awlcraft 2000/3000, Awlcraft SE, HDT Clear unchanged ===")
        if not REGRESSION: check("regression values are filled in", False, "REGRESSION is empty")
        for key, exp in REGRESSION.items():
            m = measured[key]
            got = (m["base"]["ml"], m["conv"]["ml"], m["red"]["ml"])
            check("%s: base / converter / reducer = %s mL (%s gal)" % (key, " / ".join("%.2f" % e for e in exp), " / ".join("%.5f" % (e / ML_PER_GAL) for e in exp)), got == exp,
                  "page gave " + " / ".join("None" if g is None else "%.2f" % g for g in got))
        extra = [k for k in measured if not k.startswith("awlgrip |") and REGRESSION and k not in REGRESSION]
        check("every regression run has a fixed value", not extra, extra)
        errs = ev("window.__errs || []")
        check("no page errors", not errs, errs)
    finally:
        br.close(); srv.shutdown()
    bad = results.count(False)
    print("%d of %d checks passed" % (len(results) - bad, len(results)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
