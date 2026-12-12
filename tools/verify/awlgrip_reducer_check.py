"""Awlgrip reducer basis, checked on the real testing/awlgrip.html in headless Chrome/Edge through its visible controls.

Awlgrip Topcoat (25% spray, 20% roll/brush) and 545 Epoxy Primer (25% spray, 10% roll/brush) apply their reducer percent to
base + converter, held in awlgripscript.js as a fraction of base. This check asserts, for each of the two, six rows (volume
1 gal base; area 100 ft2 at waste 0 and at the default waste, spray and roll/brush): the gallon values (tolerance 0.00001)
and the three millilitre figures the page shows (exact). It also asserts the fixed regression values for Awlcraft 2000/3000
(slider 25), Awlcraft SE and Awlgrip HDT Clear, which must not move.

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

# (label, method, mode, waste) -- mode "vol": 1 gal of base typed in; "area": 100 ft2, waste 0 or "default" (25 spray, 15 roll/brush).
ROWS = [
    ("vol 1 gal, spray",                         "spray", "vol",  None),
    ("vol 1 gal, roll/brush",                    "roll",  "vol",  None),
    ("area 100 ft2 waste 0, spray",              "spray", "area", 0),
    ("area 100 ft2 waste 0, roll/brush",         "roll",  "area", 0),
    ("area 100 ft2 default waste, spray (25%)",  "spray", "area", "default"),
    ("area 100 ft2 default waste, roll/brush (15%)", "roll", "area", "default"),
]
# Regression products: the two runs each (vol 1 gal base; area 100 ft2 waste 0).
REG_PRODUCTS = [("awlcraft2000", "spray"), ("awlcraftse", "spray"), ("awlgriphdtclear", "spray")]

# Reducer on base + converter. Per product, per row: gallons base / converter / reducer, and the page's mL base / converter / reducer.
NEW_VALUES = {
    ("awlgrip", "Topcoat"): {
        "vol 1 gal, spray":                         ((1.00000, 1.00000, 0.50000), (3785.41, 3785.41, 1892.70)),
        "vol 1 gal, roll/brush":                    ((1.00000, 0.50000, 0.30000), (3785.41, 1892.70, 1135.62)),
        "area 100 ft2 waste 0, spray":              ((0.18408, 0.18408, 0.09204), (696.81, 696.81, 348.40)),
        "area 100 ft2 waste 0, roll/brush":         ((0.13637, 0.06818, 0.04091), (516.20, 258.10, 154.86)),
        "area 100 ft2 default waste, spray (25%)":  ((0.23010, 0.23010, 0.11505), (871.01, 871.01, 435.51)),
        "area 100 ft2 default waste, roll/brush (15%)": ((0.15682, 0.07841, 0.04705), (593.63, 296.82, 178.09)),
    },
    ("545primer", "545 Primer"): {
        "vol 1 gal, spray":                         ((1.00000, 1.00000, 0.50000), (3785.41, 3785.41, 1892.70)),
        "vol 1 gal, roll/brush":                    ((1.00000, 1.00000, 0.20000), (3785.41, 3785.41, 757.08)),
        "area 100 ft2 waste 0, spray":              ((0.25391, 0.25391, 0.12696), (961.17, 961.17, 480.59)),
        "area 100 ft2 waste 0, roll/brush":         ((0.28854, 0.28854, 0.05771), (1092.24, 1092.24, 218.45)),
        "area 100 ft2 default waste, spray (25%)":  ((0.31739, 0.31739, 0.15870), (1201.46, 1201.46, 600.73)),
        "area 100 ft2 default waste, roll/brush (15%)": ((0.33182, 0.33182, 0.06636), (1256.08, 1256.08, 251.22)),
    },
}
# Awlgrip Topcoat's two volume-mode reducers, before the page's 2-decimal rounding (1892.705 reads 1892.70, 1135.623 reads 1135.62).
TOPCOAT_RED_ML = {"vol 1 gal, spray": 1892.705, "vol 1 gal, roll/brush": 1135.623}

# Fixed numbers captured from the page before the change: the base / converter / reducer millilitre figures it shows (exact match).
REGRESSION = {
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
        for (paint, _name) in NEW_VALUES:
            for label, method, mode, waste in ROWS:
                measured["%s | %s" % (paint, label)] = run(paint, method, mode, waste)
        for paint, method in REG_PRODUCTS:
            for label, mode, waste in (("vol 1 gal", "vol", None), ("area 100 ft2 waste 0", "area", 0)):
                measured["%s %s | %s" % (paint, method, label)] = run(paint, method, mode, waste)

        if dump:
            slim = {k: {"base": v["base"]["gal"], "conv": v["conv"]["gal"], "red": v["red"]["gal"], "red_ml": v["red"]["ml"],
                        "shown": [v["base"]["shown"], v["conv"]["shown"], v["red"]["shown"]], "waste_field": v["waste_field"],
                        "method": v["active_method"], "paint": v["paint"]} for k, v in measured.items()}
            print(json.dumps(slim, indent=1, ensure_ascii=False))
            return 0

        new_keys = set()
        for (paint, name), rows in NEW_VALUES.items():
            print("=== %s: reducer on base + converter ===" % name)
            for label, method, mode, waste in ROWS:
                key = "%s | %s" % (paint, label); new_keys.add(key)
                m = measured[key]; exp_gal, exp_ml = rows[label]
                got = (m["base"]["gal"], m["conv"]["gal"], m["red"]["gal"])
                got_ml = (m["base"]["ml"], m["conv"]["ml"], m["red"]["ml"])
                shown = str([m[k]["shown"] for k in ("base", "conv", "red")])
                ok = all(g is not None and abs(g - e) <= TOL for g, e in zip(got, exp_gal))
                check("%s %s: base / converter / reducer = %s gal" % (name, label, " / ".join("%.5f" % e for e in exp_gal)), ok,
                      "page gave " + " / ".join("None" if g is None else "%.5f" % g for g in got) + "; shown " + shown)
                check("%s %s: the page shows %s mL" % (name, label, " / ".join("%.2f" % e for e in exp_ml)), got_ml == exp_ml, shown)
                if paint == "awlgrip" and label in TOPCOAT_RED_ML:
                    check("%s %s: reducer reads %s mL" % (name, label, TOPCOAT_RED_ML[label]),
                          m["red"]["ml"] is not None and abs(m["red"]["ml"] - TOPCOAT_RED_ML[label]) <= 0.01, m["red"]["shown"])
                if mode == "area" and waste == "default":
                    want = "25" if method == "spray" else "15"
                    check("%s %s: waste field is at its default (%s)" % (name, label, want), m["waste_field"] == want, m["waste_field"])
                check("%s %s: the page is on the intended product and method" % (name, label), m["paint"] == paint and m["active_method"] == method,
                      (m["paint"], m["active_method"]))

        print("=== Regression: Awlcraft 2000/3000, Awlcraft SE, HDT Clear unchanged ===")
        if not REGRESSION: check("regression values are filled in", False, "REGRESSION is empty")
        for key, exp in REGRESSION.items():
            m = measured[key]
            got = (m["base"]["ml"], m["conv"]["ml"], m["red"]["ml"])
            check("%s: base / converter / reducer = %s mL (%s gal)" % (key, " / ".join("%.2f" % e for e in exp), " / ".join("%.5f" % (e / ML_PER_GAL) for e in exp)), got == exp,
                  "page gave " + " / ".join("None" if g is None else "%.2f" % g for g in got))
        # The Topcoat and 545 runs are asserted above, so they are excluded here by key; any other run must have a fixed value.
        extra = [k for k in measured if k not in new_keys and k not in REGRESSION]
        check("every regression run has a fixed value", REGRESSION and not extra, extra)
        errs = ev("window.__errs || []")
        check("no page errors", not errs, errs)
    finally:
        br.close(); srv.shutdown()
    bad = results.count(False)
    print("%d of %d checks passed" % (len(results) - bad, len(results)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
