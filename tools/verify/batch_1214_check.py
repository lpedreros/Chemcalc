"""The 2026-12-14 batch, on the real pages in headless Chrome/Edge (Supabase and analytics blocked, nothing is sent).

K2  Awlgrip: the reducer or activator suggested for a temperature (expected texts typed from the maker tables, not read
    from the page), the list and the user's own choice, the application-range and M3066 notices, the °F/°C switch, and
    the email copy and print sheet.
K3  Epifanes: weight units split exactly 2:1, the "On a scale" line for volume and area results (densities typed here),
    the whole-kit note, Area to cover with a weight unit, email, print and analytics codes.
K4  Add to Trello on an estimate that is already on a card: the question, the order of the calls, the names, the comment
    and every failure path, with the function answers faked (tools/verify/trello_handler.test.mjs tests the function).
K5d The cloth and MEKP email copies and sheets carry the notes and amounts the screen shows.

    python tools/verify/batch_1214_check.py            all sections
    python tools/verify/batch_1214_check.py --only K2  some sections

CHEMCALC_SITE points it at another tree. DevTools port 9380.
"""
import base64, http.server, json, re, sys, threading, time

import save_in_place_check as sip
import batch_1212_check as b
from common import REPO

sip.PORT = 9380

STATE = """(() => { const t = id => { const e = document.getElementById(id); return e ? e.textContent.trim() : null; };
  const sel = document.getElementById('reducerChoice'), row = document.getElementById('reducerChoiceRow');
  return { label: t('resultReducerLabel'), suggest: t('resultReducerNote'), outside: t('reducerChoiceNote'), range: t('resultRangeNote'), primer: t('resultPrimerNote'),
    listShown: !!row && getComputedStyle(row).display !== 'none', chosen: sel ? sel.value : null, codes: sel ? [...sel.options].map(o => o.value) : [],
    listLabel: t('reducerChoiceLabel'), unit: t('awlgripTempUnit'), temp: (document.getElementById('awlgripTemp') || {}).value,
    email: (document.getElementById('awlgripEmailReducerNote') || { style: {} }).style.display === 'block' ? t('awlgripEmailReducerNote') : null,
    emailLabel: t('awlgripEmailReducer'), print: t('printLetterhead') }; })()"""

SHEET = " VOC-compliant blend from the Awlgrip data sheet."
SHEETS = " VOC-compliant blends from the Awlgrip data sheet."
B59 = "3 parts T0002 (or T0001) with 7 parts T0163"
B73 = "3 parts T0003 with 7 parts T0167 (73–86°F) or 2.5 parts T0005 with 7.5 parts T0163 (73–86°F)."
B86 = "2.5 parts T0005 with 7.5 parts T0168"
SPRAY = {  # temperature: (suggestion, chosen code)
    40: ("No maker reducer range covers 40°F.", ""),
    65: ("Suggested for 65°F: T0002 Fast (55–70°F, Awlgrip reducer sheet, 2011) or T0001 Fast (60–75°F).", "T0002"),
    72: ("Suggested for 72°F: T0001 Fast (60–75°F) or T0003 Standard (70–90°F).", "T0001"),
    77: ("Suggested for 77°F: T0003 Standard (maker range 70–90°F).", "T0003"),
    95: ("Suggested for 95°F: T0005 Hot weather (maker range 90–105°F).", "T0005"),
    110: ("No maker reducer range covers 110°F.", ""),
}
SE = dict(SPRAY, **{})
SE[65] = ("Suggested for 65°F: T0001 Fast (maker range 60–75°F).", "T0001")
BRUSH = {  # temperature: (suggestion, chosen code, label)
    40: ("The Awlgrip data sheet gives no brushing blend below 59°F (15°C).", "", "Reducer (brushing blend by temperature)"),
    65: ("Suggested for 65°F: %s (maker range 59–73°F).%s" % (B59, SHEET), "T0002/T0001+T0163", "Reducer (T0002 or T0001 with T0163, 3:7)"),
    72: ("Suggested for 72°F: %s (maker range 59–73°F).%s" % (B59, SHEET), "T0002/T0001+T0163", "Reducer (T0002 or T0001 with T0163, 3:7)"),
    77: ("Suggested for 77°F: %s%s" % (B73, SHEETS), "T0003+T0167", "Reducer (T0003 with T0167, 3:7)"),
    95: ("Suggested for 95°F: %s (maker range above 86°F).%s" % (B86, SHEET), "T0005+T0168", "Reducer (T0005 with T0168, 2.5:7.5)"),
    110: ("Suggested for 110°F: %s (maker range above 86°F).%s" % (B86, SHEET), "T0005+T0168", "Reducer (T0005 with T0168, 2.5:7.5)"),
}
MIX = "OA0010 and OA0020 mixed 50/50 by volume (68–86°F)"
HDT = {
    40: ("No maker activator range covers 40°F.", "", "Activator"),
    65: ("Suggested for 65°F: OA0020 Fast (maker range 59–73°F).", "OA0020", "Activator (OA0020)"),
    72: ("Suggested for 72°F: OA0020 Fast (59–73°F) or OA0015 Medium (68–86°F) or %s." % MIX, "OA0020", "Activator (OA0020)"),
    77: ("Suggested for 77°F: OA0015 Medium (68–86°F) or %s." % MIX, "OA0015", "Activator (OA0015)"),
    95: ("Suggested for 95°F: OA0010 Slow (maker range above 86°F).", "OA0010", "Activator (OA0010)"),
    110: ("Suggested for 110°F: OA0010 Slow (maker range above 86°F).", "OA0010", "Activator (OA0010)"),
}
# temperature -> "Below"/"Above"/"" against each product's application limits
LIMITS = {"awlcraft2000": (55, 105, "(55–105°F)"), "awlgrip": (55, 105, "(55–105°F)"), "545primer": (55, 105, "(55–105°F)"),
          "awlcraftse": (50, 105, "(50–105°F; recommended 70–90°F)"), "awlgriphdtclear": (41, 86, "(41–86°F air and surface; product 59–95°F)")}
M3066 = "Below 77°F (25°C) the 545 data sheet says you may use Cold Cure Accelerator (M3066) to maintain dry and cure times (brush application)."
ALL_SPRAY, SE_CODES = ["T0002", "T0001", "T0003", "T0005"], ["T0001", "T0003", "T0005"]
HDT_CODES = ["OA0020", "OA0015", "OA0010+OA0020", "OA0010"]
BRUSH_CODES = {40: [], 65: ["T0002/T0001+T0163"], 72: ["T0002/T0001+T0163"], 77: ["T0003+T0167", "T0005+T0163"], 95: ["T0005+T0168"], 110: ["T0005+T0168"]}


def range_note(paint, t):
    lo, hi, shown = LIMITS[paint]
    where = "Below" if t < lo else "Above" if t > hi else ""
    return "%s the maker’s application range for this product %s." % (where, shown) if where else ""


def expected(paint, method, t):
    out = {"range": range_note(paint, t), "primer": "", "outside": ""}
    if paint == "545primer":
        code = "T0006" if method == "spray" else "T0031"
        out.update(suggest="545 data sheet reducer for %s: %s (no temperature range given)." % ("spray" if method == "spray" else "brush/roller", code),
                   label="Reducer (%s)" % code, listShown=False, primer=M3066 if method == "roll" and 55 <= t < 77 else "")
        return out
    if paint == "awlgriphdtclear":
        s, c, label = HDT[t]; codes = HDT_CODES
    elif paint == "awlgrip" and method == "roll":
        s, c, label = BRUSH[t]; codes = BRUSH_CODES[t]
    else:
        s, c = (SE if paint == "awlcraftse" else SPRAY)[t]
        codes = SE_CODES if paint == "awlcraftse" else ALL_SPRAY
        if paint == "awlcraft2000":
            label = "Reducer (%s, 25%%)" % (c or "T0001/T0002/T0003/T0005")
        else:
            label = "Reducer (%s)" % (c or ("T0001/T0003/T0005" if paint == "awlcraftse" else "T0001/T0002/T0003/T0005"))
    out.update(suggest=s, label=label, listShown=bool(codes), chosen=c, codes=([] if c else [""]) + codes if codes else None)
    return out


def start(p):
    p.go("/awlgrip.html")
    p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", "1")


def pick(p, paint, method):
    p.setv("paintType", paint, ("change",))
    p.ev("(() => { const b = document.querySelector('button.mp-unit-btn[data-appmethod=\"%s\"]'); if (!b.disabled) b.click(); return 1; })()" % method)


def k2(br, p, base):
    start(p)
    for paint, method in (("awlcraft2000", "spray"), ("awlgrip", "spray"), ("awlgrip", "roll"), ("545primer", "spray"), ("545primer", "roll"),
                          ("awlcraftse", "spray"), ("awlgriphdtclear", "spray")):
        pick(p, paint, method)
        wrong = []
        for t in (40, 65, 72, 77, 95, 110):
            p.setv("awlgripTemp", str(t))
            got, want = p.ev(STATE), expected(paint, method, t)
            for k, v in want.items():
                if v is not None and got[k] != v:
                    wrong.append((t, k, got[k], v))
            lines = [x for x in (want["suggest"], want["range"], want["primer"]) if x]
            if got["email"] != " ".join(lines) or not all(x in (got["print"] or "") for x in lines + [want["label"], "Temperature%s°F" % t]):
                wrong.append((t, "email/print", got["email"]))
        b.check("K2 %s %s: suggestion, list, label, notices, email and print at 40, 65, 72, 77, 95 and 110°F" % (paint, method), not wrong, wrong[:2])

    pick(p, "awlgrip", "spray"); p.setv("awlgripTemp", "95"); p.setv("reducerChoice", "T0001", ("change",)); x = p.ev(STATE)
    note = "Your choice: T0001 Fast (maker range 60–75°F). Outside the suggested range for 95°F."
    b.check("K2 another choice is allowed: the note, the label, the email and the print all say so",
            x["chosen"] == "T0001" and x["outside"] == note and x["label"] == "Reducer (T0001)" and x["emailLabel"].startswith("Reducer (T0001):") and note in (x["email"] or "") and note in x["print"], (x["chosen"], x["outside"], x["label"]))
    p.setv("awlgripTemp", "72"); y = p.ev(STATE)
    b.check("K2 the choice stays when the temperature changes, with no note once it is in range", y["chosen"] == "T0001" and y["outside"] == "" and y["label"] == "Reducer (T0001)", (y["chosen"], y["outside"]))
    pick(p, "awlcraft2000", "spray"); z = p.ev(STATE)
    b.check("K2 another product goes back to the suggestion", z["chosen"] == "T0001" and z["outside"] == "" and z["label"] == "Reducer (T0001, 25%)", (z["chosen"], z["label"]))
    pick(p, "awlgrip", "roll"); p.setv("awlgripTemp", "77"); p.setv("reducerChoice", "T0005+T0163", ("change",)); u = p.ev(STATE)
    p.setv("awlgripTemp", "95"); v = p.ev(STATE)
    b.check("K2 roll/brush: the second blend can be chosen; a temperature it does not cover returns to the sheet's blend",
            u["label"] == "Reducer (T0005 with T0163, 2.5:7.5)" and v["chosen"] == "T0005+T0168" and v["codes"] == ["T0005+T0168"], (u["label"], v["chosen"], v["codes"]))
    b.check("K2 the list is named for what it holds", u["listLabel"] == "Reducer you’ll use" and (pick(p, "awlgriphdtclear", "spray") or p.ev(STATE)["listLabel"] == "Activator you’ll use"), u["listLabel"])

    pick(p, "awlgrip", "spray"); p.setv("awlgripTemp", "77"); p.click('.mp-unit-btn[data-system="metric"]'); m = p.ev(STATE)
    b.check("K2 Metric: 25°C, with the maker's °C figures", m["temp"] == "25" and m["unit"] == "°C" and m["suggest"] == "Suggested for 25°C: T0003 Standard (maker range 21–32°C).", (m["temp"], m["suggest"]))
    p.setv("awlgripTemp", "18"); n = p.ev(STATE)
    p.click('.mp-unit-btn[data-system="imperial"]'); f = p.ev(STATE); p.click('.mp-unit-btn[data-system="metric"]'); back = p.ev(STATE)
    b.check("K2 the °F/°C switch converts the typed temperature and restores it unchanged",
            n["suggest"] == "Suggested for 18°C: T0002 Fast (13–21°C, Awlgrip reducer sheet, 2011) or T0001 Fast (16–24°C)." and f["temp"] == "64" and back["temp"] == "18", (n["suggest"], f["temp"], back["temp"]))
    pick(p, "545primer", "roll"); p.setv("awlgripTemp", "24"); c = p.ev(STATE); p.setv("awlgripTemp", "25"); d = p.ev(STATE)
    b.check("K2 545 by brush in Metric: the M3066 note below 25°C only", c["primer"] == M3066 and d["primer"] == "", (c["primer"], d["primer"]))
    metric = {}
    for deg in (12, 13, 15, 24, 25):
        p.setv("awlgripTemp", str(deg)); metric[deg] = p.ev(STATE)
    b.check("K2 545 by brush in Metric: the M3066 note shows from 13°C (the product's lowest) up to 25°C, and not below 13°C beside the out-of-range notice",
            [metric[d]["primer"] == M3066 for d in (12, 13, 15, 24, 25)] == [False, True, True, True, False] and metric[12]["range"].startswith("Below the maker") and metric[13]["range"] == "",
            {d: (metric[d]["primer"][:10], metric[d]["range"][:12]) for d in metric})
    p.click('.mp-unit-btn[data-system="imperial"]')
    seen = {}
    for deg in (40, 50, 54, 55, 60, 76, 77):
        p.setv("awlgripTemp", str(deg)); seen[deg] = p.ev(STATE)
    want_note = {deg: 55 <= deg < 77 for deg in seen}
    b.check("K2 545 by brush: the M3066 note shows at 60°F, and is hidden at 50°F (the out-of-range notice only) and at 77°F; the screen, the email and the print agree",
            all((seen[d]["primer"] == M3066) == want_note[d] and ("M3066" in (seen[d]["email"] or "")) == want_note[d] and ("M3066" in (seen[d]["print"] or "")) == want_note[d] for d in seen)
            and seen[50]["range"].startswith("Below the maker") and seen[50]["primer"] == "" and seen[54]["primer"] == "" and seen[55]["primer"] == M3066 and seen[76]["primer"] == M3066 and seen[77]["primer"] == "",
            {d: (seen[d]["primer"][:8], seen[d]["range"][:8]) for d in seen})
    pick(p, "545primer", "spray"); p.setv("awlgripTemp", "60"); sp_ = p.ev(STATE)
    b.check("K2 545 by spray at 60°F: no M3066 note on screen, in the email or on the print", sp_["primer"] == "" and "M3066" not in (sp_["email"] or "") and "M3066" not in (sp_["print"] or ""), sp_["primer"])
    pick(p, "545primer", "roll")
    p.click('.mp-unit-btn[data-system="imperial"]'); pick(p, "awlgrip", "spray"); p.setv("awlgripTemp", ""); e = p.ev(STATE)
    b.check("K2 no temperature: asks for one, chooses nothing, keeps the generic label",
            e["suggest"] == "Enter a temperature to see the maker’s suggestion." and e["chosen"] == "" and e["label"] == "Reducer (T0001/T0002/T0003/T0005)" and e["range"] == "", (e["suggest"], e["label"]))
    p.setv("awlgripTemp", "77"); p.setv("inputValue", ""); g = p.ev(STATE)
    b.check("K2 with no amount the advice stays on screen and leaves the email copy", g["suggest"].startswith("Suggested for 77°F") and g["email"] is None, (g["suggest"], g["email"]))

    start(p); first = p.ev(STATE)
    b.check("K2 a fresh page starts at 77°F on T0003", first["temp"] == "77" and first["chosen"] == "T0003", (first["temp"], first["chosen"]))
    pick(p, "awlgrip", "roll"); time.sleep(0.2)
    p.ev("""(() => { window.getAuthState = () => ({ user: { email: 'person@example.test' } }); window.markEmailCaptured = async () => {};
      Object.defineProperty(_sb, 'functions', { configurable: true, get: () => ({ invoke: async (n, o) => { window.__sent = o.body; return { data: {}, error: null }; } }) });
      window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: window.getAuthState() })); return 1; })()""")
    pick(p, "545primer", "roll"); p.setv("awlgripTemp", "60"); p.click("#btnEmailResults"); time.sleep(0.5)
    html = (p.ev("window.__sent || null") or {}).get("resultsHtml", "")
    limit = int(re.search(r"MAX_RESULTS_HTML\s*=\s*(\d+)", (REPO / "supabase/functions/send-results/handler.ts").read_text(encoding="utf-8")).group(1))
    b.check("K2 Email Me (captured, not sent) carries the advice within the server's %d character limit" % limit, "M3066" in html and "below" in html.lower() and len(html) <= limit, len(html))
    pdf = base64.b64decode(br.ws.call("Page.printToPDF", {"printBackground": True})["data"])
    b.check("K2 the longest sheet (545 by brush at 60°F) is one page", len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", pdf)) == 1)
    logged = p.ev("window.__logged.slice(-1)[0] || null")
    b.check("K2 the analytics inputs carry the temperature with its unit and the code",
            bool(logged) and logged["inputs"].get("temperature") == {"value": 40, "unit": "f"} and logged["inputs"].get("reducerCode") == "T0031", logged and logged["inputs"])
    b.check("K2 no page errors", p.errs() == [], p.errs())


EPI = """(() => { const t = id => { const e = document.getElementById(id); return e ? e.textContent.trim() : null; };
  const shown = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
  const unit = document.getElementById('volumeUnit');
  return { unit: unit.value, off: [...unit.options].filter(o => o.disabled).map(o => o.value), field: document.querySelector('label[for="totalVolume"]').textContent,
    aLabel: t('resultBaseLabel'), a: t('resultBase'), bLabel: t('resultHardenerLabel'), b: t('resultHardener'), scale: shown('epifanesScaleBox') ? t('epifanesScaleNote') : null,
    kit: shown('epifanesKitNote') ? t('epifanesKitNote') : null, print: t('printLetterhead') }; })()"""
KIT = "Mixing a whole kit? Pour all of B into A — the cans are pre-weighed (e.g. 500 g A + 250 g B)."
# Epifanes safety data sheet densities (g/cm3), typed here independently of the page
DENSITY = {"en009": (1.07, 1.05165), "en010": (1.07, 1.05165), "en012": (1.042, 1.05), "en013": (1.042, 1.05), "en105": (1.05, 1.05165), "en110": (1.25, 1.05)}
ML = {"ccs": 1, "ounces": 29.5735, "liters": 1000, "quarts": 946.353, "gallons": 3785.41}
TAIL = " (approximate: colour changes the weight (1.10–1.30 g/cm³)). Weighing is recommended for colour products."


def scale_text(product, ml, unit):
    a_d, b_d = DENSITY[product]
    grams = ml * 3 / (2 / a_d + 1 / b_d)      # weight of the whole mix, then 2:1
    metric = unit in ("ccs", "liters")
    show = lambda g: "{:,.1f} g".format(g) if metric else "{:,.2f} oz wt".format(g / 28.349523125)
    return "On a scale: A %s, B %s%s" % (show(grams * 2 / 3), show(grams / 3), TAIL if product in ("en105", "en110") else ".")


def k3(br, p, base):
    p.go("/epifanespoly.html")
    wrong = []
    for unit, label, digits, amount in (("grams", "g", 1, "750"), ("kilograms", "kg", 3, "1.5"), ("ozwt", "oz wt", 2, "32"), ("pounds", "lb", 3, "5")):
        p.setv("volumeUnit", unit, ("change",)); p.setv("totalVolume", amount)
        got = p.ev(EPI)
        fmt = lambda v: "{:,.{d}f} {u}".format(v, d=digits, u=label)
        want = {"a": fmt(float(amount) * 2 / 3), "b": fmt(float(amount) / 3), "aLabel": "Component A (clear), by weight", "bLabel": "Component B (hardener), by weight",
                "scale": None, "kit": KIT, "field": "Total Mixed Weight Needed"}
        wrong += [(unit, k, got[k], v) for k, v in want.items() if got[k] != v]
        if not all(x in got["print"] for x in (want["a"], want["b"], "by weight", KIT)):
            wrong.append((unit, "print", got["print"][-200:]))
    b.check("K3 weight units: A is 2/3 and B is 1/3 of the typed weight, in that unit, on screen and on the sheet", not wrong, wrong[:3])
    p.setv("epifanesProduct", "en110", ("change",)); p.setv("volumeUnit", "grams", ("change",)); p.setv("totalVolume", "900"); got = p.ev(EPI)
    b.check("K3 no density in weight mode: the densest colour product splits 900 g into 600 and 300 g", (got["a"], got["b"]) == ("600.0 g", "300.0 g"), (got["a"], got["b"]))

    wrong = []
    for product in DENSITY:
        p.setv("epifanesProduct", product, ("change",))
        for unit, amount in (("ccs", "750"), ("liters", "2"), ("ounces", "16"), ("quarts", "1"), ("gallons", "1")):
            p.setv("volumeUnit", unit, ("change",)); p.setv("totalVolume", amount)
            got, want = p.ev(EPI), scale_text(product, float(amount) * ML[unit], unit)
            if got["scale"] != want or want not in got["print"] or got["field"] != "Total Mixed Volume Needed":
                wrong.append((product, unit, got["scale"], want))
    b.check("K3 volume units: the scale line for all six products in all five units (grams or oz wt), the colour products marked approximate", not wrong, wrong[:2])

    p.setv("volumeUnit", "kilograms", ("change",)); p.setv("totalVolume", "1.5")
    p.click('.mp-unit-btn[data-input-mode="area"]'); p.setv("epifanesArea", "100"); area = p.ev(EPI)
    ml = float(re.search(r"\(([\d,.]+) mL\)", p.text("resultTotal") or "(0 mL)").group(1).replace(",", "")) if "mL)" in (p.text("resultTotal") or "") else None
    b.check("K3 Area to cover: weight units are switched off and a weight unit becomes its volume unit", area["off"] == ["grams", "kilograms", "ozwt", "pounds"] and area["unit"] == "liters", (area["unit"], area["off"]))
    litres = float((p.text("resultTotal") or "0").split()[0].replace(",", ""))
    a_g = float(re.search(r"A ([\d,.]+) g", area["scale"] or "A 0 g").group(1).replace(",", ""))
    a_d, b_d = DENSITY["en110"]
    b.check("K3 Area to cover: the scale line belongs to the total shown", abs(a_g - litres * 1000 * 2 / (2 / a_d + 1 / b_d)) < 25 and area["scale"] in area["print"], (area["scale"], litres))
    p.click('.mp-unit-btn[data-input-mode="volume"]'); back = p.ev(EPI)
    b.check("K3 back to Total amount: the weight unit and its result return", back["unit"] == "kilograms" and back["a"] == "1.000 kg" and back["off"] == [], (back["unit"], back["a"]))
    p.click('.mp-unit-btn[data-input-mode="area"]'); p.setv("volumeUnit", "gallons", ("change",)); p.click('.mp-unit-btn[data-input-mode="volume"]')
    b.check("K3 a unit picked in Area to cover is kept", p.ev(EPI)["unit"] == "gallons", p.ev(EPI)["unit"])

    p.ev("""(() => { window.getAuthState = () => ({ user: { email: 'person@example.test' } }); window.markEmailCaptured = async () => {};
      Object.defineProperty(_sb, 'functions', { configurable: true, get: () => ({ invoke: async (n, o) => { window.__sent = o.body; return { data: {}, error: null }; } }) });
      window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: window.getAuthState() })); return 1; })()""")
    limit = int(re.search(r"MAX_RESULTS_HTML\s*=\s*(\d+)", (REPO / "supabase/functions/send-results/handler.ts").read_text(encoding="utf-8")).group(1))

    def email():
        p.ev("window.__sent = null; 1"); p.click("#btnEmailResults"); time.sleep(0.5)
        return (p.ev("window.__sent || null") or {}).get("resultsHtml", "")

    p.click('.mp-unit-btn[data-input-mode="area"]'); p.setv("epifanesArea", "1000"); html = email()
    b.check("K3 the longest email (area mode, colour product) has the scale line and the kit note within %d characters" % limit,
            "On a scale: A " in html and KIT in html and "Coverage used" in html and len(html) <= limit, len(html))
    pdf = base64.b64decode(br.ws.call("Page.printToPDF", {"printBackground": True})["data"])
    b.check("K3 the longest sheet is one page", len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", pdf)) == 1)
    p.click('.mp-unit-btn[data-input-mode="volume"]'); p.setv("volumeUnit", "pounds", ("change",)); p.setv("totalVolume", "3"); html = email()
    b.check("K3 the weight email says by weight and has no scale line", "by weight" in html and "2.000 lb" in html and "On a scale" not in html and KIT in html, html[:200])
    logged = p.ev("window.__logged.slice(-1)[0] || null") or {}
    total = (logged.get("inputs") or {}).get("totalWeight") or {}
    b.check("K3 analytics uses the mass codes, with grams as the base figure",
            total.get("unit") == "lb" and total.get("baseUnit") == "g" and abs(total.get("base", 0) - 3 * 453.59237) < 0.01 and (logged.get("results") or {}).get("base", {}).get("unit") == "lb", total)
    p.setv("volumeUnit", "ozwt", ("change",))
    b.check("K3 ounces by weight are logged as OZ, not FLOZ", (p.ev("window.__logged.slice(-1)[0]")["inputs"]["totalWeight"]["unit"]) == "oz")
    b.check("K3 no page errors", p.errs() == [], p.errs())


TRELLO_SETUP = """(() => {
  const w = window; w.__t = { calls: [], alerts: [], confirms: [], saved: [], attachments: [], card: null, fail: {}, linked: null,
    data: { estimateNumber: 'EST-20261213-0001', estimateDate: '2026-12-13', estimateValidUntil: '2026-12-23', clientCompany: '', clientFirst: 'Ada', clientLast: 'Lovelace',
      clientPhone: '555-0100', clientEmail: 'ada@example.test', boatYear: '2004', boatMake: 'Robalo', boatModel: 'R240', boatName: 'Spyder', boatNumber: '', boatHIN: 'HIN123',
      grandTotal: 1000, scopeNotes: 'Repair the keel.', tasks: [{ name: 'Keel', rows: [{ hours: 4 }] }] } };
  const t = w.__t;
  w._trelloConnected = true; w._trelloListId = 'listA001'; w._trelloListName = 'Sent'; w._trelloBoardName = 'Jobs';
  w.alert = m => t.alerts.push(String(m)); w.confirm = m => { t.confirms.push(String(m)); return true; };
  w.saveCurrentEstimate = async () => ({ data: { id: '00000000-0000-4000-8000-000000000001' } });
  w.collectEstimateData = () => JSON.parse(JSON.stringify(t.data));
  w.logoCopyNeeded = undefined; w._pdfAskView = async () => 'summary';
  // the fake data's amounts as the page would show them: tasks at $100 an hour, materials the rest of the total
  w._cardMoney = () => { const p = t.data.tasks.map(k => k.rows.reduce((s, r) => s + r.hours, 0) * 100); return { taskPrices: p, materials: t.data.grandTotal - p.reduce((s, x) => s + x, 0), rate: 100 }; };
  w._snapBuild = async () => ({ html: '<p></p>', logoNote: '' });
  w._pdfRequest = async () => { if (t.fail.pdf) throw Object.assign(new Error('x'), { reason: 'the PDF service is busy' }); return { pdfBase64: 'JVBERi0xLjQK' }; };
  _sb.from = () => { const q = { op: 'select', payload: null }; const api = { select() { return api; }, eq() { return api; }, update(p) { q.op = 'update'; q.payload = p; return api; },
    then(ok, no) { if (q.op === 'update') t.saved.push(Object.keys(q.payload).sort().join(',')); return Promise.resolve({ data: q.op === 'select' ? [{ trello_card_id: t.linked }] : [], error: null }).then(ok, no); } }; return api; };
  w._trelloCall = async (body) => {
    t.calls.push(body);
    const boom = (f) => { const e = new Error(f.message); e.status = f.status; throw e; };
    if (t.fail[body.action]) boom(t.fail[body.action]);
    if (body.action === 'card') { t.card = { id: 'cardNEW01', name: body.name, desc: body.desc, closed: false }; t.attachments = []; return { card: { id: 'cardNEW01' } }; }
    if (body.action === 'cardState') return t.card ? { found: true, card: Object.assign({}, t.card), attachments: t.attachments.map(a => Object.assign({}, a)) } : { found: false };
    if (body.action === 'attach') { t.attachments.push({ id: 'att' + (t.attachments.length + 1), name: body.filename, date: '2026-12-13T10:0' + t.attachments.length + ':00Z' }); return { attachment: { id: 'x' } }; }
    if (body.action === 'versionAttachment') { t.attachments.find(a => a.id === body.idAttachment).name = body.newName; return { path: 'rename' }; }
    if (body.action === 'updateCard') { t.card.name = body.name; t.card.desc = body.desc; }
    return { ok: true };
  };
  return 1; })()"""


def k4(br, p, base):
    p.go("/estimate.html")
    p.ev(TRELLO_SETUP)
    modal = "getComputedStyle(document.getElementById('trelloPdfChoiceModal')).display"
    buttons = "Array.from(document.querySelectorAll('#trelloPdfChoiceButtons button')).map(b => b.textContent)"

    def press(answer=None):
        """Add to Trello; answer the card question with that button. Returns (question, buttons, actions, alerts)."""
        p.ev("__t.calls = []; __t.alerts = []; __t.confirms = []; __t.saved = []; window.__done = false; addToTrello().then(() => { window.__done = true; }); 1")
        asked, shown = None, None
        for _ in range(60):
            time.sleep(0.1)
            if p.ev(modal) == "flex":
                asked = p.ev("document.querySelector('#trelloPdfChoiceModal .modal-sub').textContent"); shown = p.ev(buttons)
                if answer is None:
                    break
                p.ev("Array.from(document.querySelectorAll('#trelloPdfChoiceButtons button')).find(b => b.textContent === %s).click(); 1" % json.dumps(answer))
            if p.ev("window.__done"):
                break
        return asked, shown, [c["action"] for c in p.ev("__t.calls")], p.ev("__t.alerts")

    UPDATE, NEW = "Update that card with a new version", "Create a new card"
    asked, _, actions, alerts = press()
    name = p.ev("estimateFileName(__t.data, '')")
    b.check("K4 an estimate on no card goes as before: no question, card then PDF", asked is None and actions == ["card", "attach"] and "Card added to Trello" in alerts[0], (asked, actions))
    p.ev("__t.linked = 'cardNEW01'; __t.data.grandTotal = 1250; __t.data.tasks = [{ name: 'Keel', rows: [{ hours: 6 }] }, { name: 'Paint', rows: [{ hours: 2 }] }]; 1")
    asked, shown, actions, alerts = press(UPDATE)
    want_q = "This estimate is already on Trello: " + p.ev("estimateTitle(__t.data)")
    b.check("K4 an estimate on a card asks: update, new or cancel", asked == want_q and shown == [UPDATE, NEW, "Cancel"], (asked, shown))
    b.check("K4 update of a card made with a V1 PDF: upload, rewrite the card, comment; nothing renamed, no new card", actions == ["cardState", "attach", "updateCard", "comment"], actions)
    v1, v2 = name[:-4] + " V1.pdf", name[:-4] + " V2.pdf"
    b.check("K4 the first PDF is V1 and the new one is V2", [a["name"] for a in p.ev("__t.attachments")] == [v1, v2], p.ev("__t.attachments"))
    b.check("K4 the card's name is not changed by the update", p.ev("__t.card.name") == p.ev("estimateTitle(__t.data)") and p.ev("__t.calls.find(c => c.action === 'updateCard').name") == p.ev("estimateTitle(__t.data)"), p.ev("__t.card.name"))
    text = p.ev("__t.calls.find(c => c.action === 'comment').text")
    today = p.ev("new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })")
    want = ("Use for final billing: %s. Previous version(s): %s. Changes since the last version:\n"
            "- Total: $1,000.00 → $1,250.00\n- Materials: $600.00 → $450.00\n- Task hours: Keel 4.0 → 6.0\n- Task price: Keel $400.00 → $600.00\n- Task added: Paint (2.0 hrs)") % (v2, v1)
    first, _, rest = text.partition("\n")
    b.check("K4 the comment lists exactly what changed, read from the card as it was",
            re.fullmatch(r"Estimate updated %s at \d{1,2}:\d\d (AM|PM) \(version 2\)\." % re.escape(today), first) is not None and rest == want, text)
    b.check("K4 only the sync time is written back; the card id is kept", p.ev("__t.saved") == ["trello_synced_at"], p.ev("__t.saved"))
    b.check("K4 the popup's own wording returns afterwards", p.ev("document.getElementById('trelloPdfChoiceTitle').textContent") == "Which version goes on the Trello card?", "")
    _, _, _, _ = press(UPDATE)
    text = p.ev("__t.calls.find(c => c.action === 'comment').text")
    b.check("K4 a second update numbers on (V3, version 3) and says when nothing changed",
            [a["name"] for a in p.ev("__t.attachments")] == [v1, v2, name[:-4] + " V3.pdf"] and "(version 3)" in text and text.endswith("No changes found in the totals, tasks or details; the PDF was resent."), text)

    _, _, actions, alerts = press("Cancel")
    b.check("K4 Cancel: nothing on Trello changes", actions == ["cardState"] and alerts == [], (actions, alerts))
    p.ev("__t.card.closed = true; 1"); _, shown, _, _ = press("Cancel")
    b.check("K4 an archived card says it stays archived", shown[0] == "Update the archived card (it stays archived)", shown)
    p.ev("__t.card.closed = false; 1")
    _, _, actions, _ = press(NEW)
    b.check("K4 Create a new card does what Add to Trello always did", actions == ["cardState", "card", "attach"] and p.ev("__t.attachments.map(a => a.name)") == [v1], actions)

    p.ev("__t.card = null; 1"); asked, _, actions, alerts = press()
    b.check("K4 card gone: no question, a new card, and the message says so", asked is None and actions == ["cardState", "card", "attach"] and "The earlier card was not found on Trello" in alerts[0], (actions, alerts))
    p.ev("__t.fail = { cardState: { status: 400, message: 'Unknown action.' } }; window.__errs.length = 0; 1"); asked, _, actions, alerts = press()
    b.check("K4 function not deployed yet: a new card as today, with the short notice and no error",
            asked is None and actions == ["cardState", "card", "attach"] and alerts[0].endswith("Card updates are not switched on yet; a new card was created.") and p.errs() == [], (actions, alerts, p.errs()))
    p.ev("__t.fail = { cardState: { status: 502, message: 'Could not reach Trello. Please try again.' } }; 1"); _, _, actions, alerts = press()
    b.check("K4 the card cannot be checked: nothing is created", actions == ["cardState"] and "Nothing was changed on Trello" in alerts[0], (actions, alerts))
    p.ev("__t.attachments = [{ id: 'old1', name: %s, date: '2026-12-01' }]; __t.fail = {}; 1" % json.dumps(name))   # a card made before PDFs carried a version number
    _, _, actions, alerts = press(UPDATE)
    b.check("K4 update of a card with a plain-named PDF: the new PDF is uploaded as V2 first, then the plain one becomes V1",
            actions == ["cardState", "attach", "versionAttachment", "updateCard", "comment"] and [a["name"] for a in p.ev("__t.attachments")] == [v1, v2] and "The earlier PDF is now named" in alerts[0],
            (actions, p.ev("__t.attachments")))
    text = p.ev("__t.calls.find(c => c.action === 'comment').text")
    b.check("K4 that comment names the new V2 file and lists V1 as the previous version", ("Use for final billing: %s. Previous version(s): %s." % (v2, v1)) in text and "(version 2)" in text, text)
    p.ev("__t.attachments = [{ id: 'old1', name: %s, date: '2026-12-01' }, { id: 'hand1', name: 'Invoice ' + estimateTitle(__t.data).split(' - ').pop() + ' notes.pdf', date: '2026-12-02' }]; __t.fail = {}; 1" % json.dumps(name))
    press(UPDATE)
    b.check("K4 a PDF someone attached by hand with the estimate number in the middle is not renamed", "Invoice " in " ".join(a["name"] for a in p.ev("__t.attachments")) and
            [a["name"] for a in p.ev("__t.attachments")].count(name[:-4] + " V1.pdf") == 1 and any(a["name"].endswith(" notes.pdf") and a["name"].startswith("Invoice ") for a in p.ev("__t.attachments")), p.ev("__t.attachments"))
    p.ev("__t.attachments = [{ id: 'old1', name: %s, date: '2026-12-01' }]; __t.fail = { versionAttachment: { status: 502, message: 'Trello is busy.' } }; 1" % json.dumps(name))
    _, _, actions, alerts = press(UPDATE)
    b.check("K4 renaming fails after the upload: reported with the name to give it by hand, the card is still updated",
            actions == ["cardState", "attach", "versionAttachment", "updateCard", "comment"] and "could not be renamed" in alerts[0] and "by hand" in alerts[0] and "Nothing new was uploaded" not in alerts[0], (actions, alerts))
    p.ev("__t.attachments = [{ id: 'att1', name: %s, date: '2026-12-01' }]; __t.fail = { attach: { status: 502, message: 'Trello is busy.' } }; 1" % json.dumps(v1))
    _, _, actions, alerts = press(UPDATE)
    b.check("K4 upload fails: nothing on the card changes (no rename, no description, no comment)",
            actions == ["cardState", "attach"] and "could not be attached" in alerts[0] and "Nothing on the card was changed" in alerts[0] and [a["name"] for a in p.ev("__t.attachments")] == [v1], (actions, alerts))
    p.ev("__t.fail = { comment: { status: 502, message: 'Trello is busy.' } }; 1"); _, _, actions, alerts = press(UPDATE)
    b.check("K4 comment fails: reported only, no second card", actions[-2:] == ["updateCard", "comment"] and "card" not in actions and "could not be added" in alerts[0], (actions, alerts))
    p.ev("__t.fail = { pdf: true }; 1"); _, _, actions, alerts = press(UPDATE)
    b.check("K4 no PDF: the card is not changed", actions == ["cardState"] and "the Trello card was not changed" in alerts[0] and p.ev("__t.confirms") == [], (actions, alerts))
    b.check("K4 the button is free again and no page errors", p.ev("[_trelloAddBusy, document.getElementById('addToTrelloBtn').disabled]") == [False, False] and p.errs() == [], p.errs())


STUB = """(() => { window.getAuthState = () => ({ user: { email: 'person@example.test' } }); window.markEmailCaptured = async () => {};
  Object.defineProperty(_sb, 'functions', { configurable: true, get: () => ({ invoke: async (n, o) => { window.__sent = o.body; return { data: {}, error: null }; } }) });
  window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: window.getAuthState() })); return 1; })()"""


def k5d(br, p, base):
    limit = int(re.search(r"MAX_RESULTS_HTML\s*=\s*(\d+)", (REPO / "supabase/functions/send-results/handler.ts").read_text(encoding="utf-8")).group(1))

    def email():
        p.ev("window.__sent = null; 1"); p.click("#btnEmailResults"); time.sleep(0.5)
        return (p.ev("window.__sent || null") or {}).get("resultsHtml", "")

    def text(i): return p.text(i) or ""
    def sheet(): return text("printLetterhead")
    def pages(): return len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", base64.b64decode(br.ws.call("Page.printToPDF", {"printBackground": True})["data"])))

    p.go("/clothcalc.html"); p.ev(STUB); p.setv("length", "100"); p.setv("width", "50")
    cost = "document.querySelector('#resin-cost, #resinCost, input[id*=ost][type=number]')"
    p.ev("(() => { const e = %s; e.value = '80'; e.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()" % cost)
    for resin in ("polyester", "vinylester", "epoxy"):
        p.setv("resin-type", resin, ("change",)); time.sleep(0.3)
        html = email()
        must = [text("cloth-estimates-note"), text("cloth-resin-ratio"), "Working Time:</p>"[:-4] + " " + text("working-time"), text("cost-hint")]
        mekp = "MEKP Catalyst: %s • %s • %s" % (text("mekp-percentage"), text("mekp-ccs"), text("mekp-drops"))
        missing = [x for x in must if not x or x not in html]
        b.check("K5d cloth %s email has the estimates note, ratio, working time and cost basis%s" % (resin, "" if resin == "epoxy" else ", and the MEKP amounts"),
                not missing and ((mekp in html) if resin != "epoxy" else "MEKP Catalyst" not in html) and len(html) <= limit, (missing, len(html)))
        b.check("K5d cloth %s sheet has the cost basis and the estimates note, on one page" % resin,
                text("cost-hint") in sheet() and text("cloth-estimates-note") in sheet() and pages() == 1, sheet()[-300:])
    p.ev("(() => { const e = %s; e.value = ''; e.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()" % cost); time.sleep(0.3)
    html = email()
    b.check("K5d cloth with no price: no cost-basis line in the email or on the sheet", "Estimated cost" not in html.replace("Estimated Cost:", "") and "Estimated cost" not in sheet(), html[-300:])

    p.go("/mekpcalc.html"); p.ev(STUB); p.setv("resinVolume", "1"); p.setv("ambientTemp", "55"); time.sleep(0.3)
    html = email(); note = text("mekpDropsNote")
    b.check("K5d MEKP email has the drops note", bool(note) and note in html and len(html) <= limit, html[-300:])
    b.check("K5d MEKP sheet has the drops note and the cold warning, on one page", note in sheet() and "below 60°F" in sheet() and pages() == 1, sheet()[-300:])
    b.check("K5d no page errors", p.errs() == [], p.errs())


SECTIONS = {"K2": k2, "K3": k3, "K4": k4, "K5d": k5d}


def main():
    only = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else list(SECTIONS)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for name in only:
            br = sip.Browser(width=1280, height=1000)
            try:
                br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": b.BLOCK + ["*ipapi.co*"]})
                SECTIONS[name](br, b.Page(br, base), base)
            except Exception as e:
                b.check("%s ran" % name, False, e)
            finally:
                br.close()
    finally:
        srv.shutdown()
    bad = sum(1 for r in b.results if not r)
    print("%d of %d checks passed" % (len(b.results) - bad, len(b.results)))
    sys.exit(1 if bad or not b.results else 0)


if __name__ == "__main__":
    main()
