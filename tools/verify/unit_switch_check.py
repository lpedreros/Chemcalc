"""Metric and Imperial change how a job is written, never the job: the cloth, Awlgrip and Alexseal pages.

    python tools/verify/unit_switch_check.py                every section (exit code 0 only if every check passes)
    python tools/verify/unit_switch_check.py --only cloth   cloth or paint

Drives the real pages in headless Chrome/Edge with Supabase and analytics blocked. CHEMCALC_SITE points it at another
tree. DevTools port 9386.
"""
import sys
sys.dont_write_bytecode = True
import http.server, re, threading, time

import batch_1212_check as b
import save_in_place_check as sip

sip.PORT = 9386
BLOCK = b.BLOCK + ["*ipapi.co*", "*botpress*"]


def val(p, *ids):
    return p.ev("[%s].map(i => document.getElementById(i).value)" % ",".join("'%s'" % i for i in ids))


def put(p, ident, value):
    p.setv(ident, value)


def pick(p, ident, value):
    p.setv(ident, value, ("change",))


def to(p, system):
    p.click('.mp-unit-btn[data-system="%s"]' % system)
    time.sleep(0.1)


def amount(text):
    """What a shown volume comes to in mL, and one step of its last digit in mL."""
    found = re.search(r"([\d.]+)\s*mL", text or "")
    size = 1.0
    if not found:
        found, size = re.search(r"([\d.]+)\s*(?:L\b|Liters)", text or ""), 1000.0
    if not found:
        return None, 0
    number = found.group(1)
    places = len(number.split(".")[1]) if "." in number else 0
    return float(number) * size, size * 10 ** -places


def same(before, after):
    a, step_a = amount(before)
    z, step_z = amount(after)
    return a is not None and z is not None and abs(a - z) <= max(step_a, step_z) + 2e-5 * a


def cloth(br, p):
    p.go("/clothcalc.html")
    pick(p, "material-type-1", "csm_1.5"); pick(p, "surface", "foam")
    for number, system, unit, partner, number_there in [
            ("71", "imperial", "in", "cm", "180.34"), ("5.9167", "imperial", "ft", "m", "1.80341"),
            ("180.34", "metric", "cm", "in", "71"), ("1.5", "metric", "m", "ft", "4.92126")]:
        to(p, system)
        pick(p, "units", unit); put(p, "length", number); put(p, "width", number)
        other = "metric" if system == "imperial" else "imperial"
        to(p, other)
        there = val(p, "length", "width", "units")
        to(p, system)
        b.check("cloth %s %s goes to %s %s and comes back as typed" % (number, unit, number_there, partner),
                there == [number_there, number_there, partner] and val(p, "length", "width", "units") == [number, number, unit],
                (there, val(p, "length", "width", "units")))
    for system, unit, partner, number in [("imperial", "gal", "liter", "45.50"), ("imperial", "lb", "kg", "45.50"),
                                          ("metric", "liter", "gal", "12.00"), ("metric", "kg", "lb", "9.75")]:
        to(p, system)
        pick(p, "resin-cost-unit", unit); put(p, "resin-cost", number)
        to(p, "metric" if system == "imperial" else "imperial")
        there = val(p, "resin-cost", "resin-cost-unit")
        to(p, system)
        b.check("cloth price per %s goes to per %s and comes back as typed" % (unit, partner),
                there[1] == partner and float(there[0]) > 0 and there[0] != number and val(p, "resin-cost", "resin-cost-unit") == [number, unit], there)
    for system, unit, partner in [("imperial", "gal", "l"), ("imperial", "qt", "ml"), ("imperial", "floz", "ml"),
                                  ("metric", "l", "gal"), ("metric", "ml", "floz")]:
        to(p, system)
        pick(p, "result-volume-unit", unit)
        to(p, "metric" if system == "imperial" else "imperial")
        there = val(p, "result-volume-unit")[0]
        to(p, system)
        b.check("cloth answer in %s goes to %s and back" % (unit, partner),
                there == partner and val(p, "result-volume-unit")[0] == unit, (there, val(p, "result-volume-unit")))

    to(p, "imperial")
    pick(p, "units", "in"); put(p, "length", "71"); put(p, "width", "48"); pick(p, "result-volume-unit", "floz")
    pick(p, "resin-cost-unit", "gal"); put(p, "resin-cost", "45.50")
    read = lambda: (p.text("total-area"), p.text("split-board"), p.text("resin-volume"), p.text("estimated-cost"))
    before, heat = read(), val(p, "temperature")
    to(p, "metric")
    after = read()
    b.check("cloth 71 x 48 in is the same job in Metric: same area, same board soak, the total within the catalogs' 2 percent",
            after[0] == before[0] and same(before[1], after[1]) and abs(amount(after[2])[0] / amount(before[2])[0] - 1) <= 0.02, (before, after))
    money = lambda row: float(re.sub(r"[^\d.]", "", row[3])) / amount(row[2])[0]
    b.check("...and resin costs the same per milliliter", abs(money(after) / money(before) - 1) <= 0.001, (before[3], after[3]))
    to(p, "imperial")
    b.check("...and there and back the whole job reads as before, temperature included",
            read() == before and val(p, "temperature") == heat and val(p, "length", "width", "resin-cost") == ["71", "48", "45.50"],
            (read(), val(p, "temperature", "length", "resin-cost")))
    to(p, "metric"); put(p, "length", "100"); to(p, "imperial")
    b.check("a number edited in between counts", val(p, "length", "width", "units") == ["39.3701", "48", "in"], val(p, "length", "width", "units"))
    put(p, "length", ""); put(p, "width", "0"); put(p, "resin-cost", "-5")
    to(p, "metric")
    b.check("empty, zero and a minus stay as they are",
            val(p, "length", "width", "resin-cost", "units", "resin-cost-unit") == ["", "0", "-5", "cm", "liter"],
            val(p, "length", "width", "resin-cost", "units", "resin-cost-unit"))
    to(p, "imperial")
    put(p, "length", "71")
    pick(p, "units", "ft")
    b.check("the small unit menu alone keeps the number", val(p, "length")[0] == "71", val(p, "length"))
    to(p, "metric")
    b.check("...and the switch then converts from what the menu says", val(p, "length", "units") == ["21.6408", "m"], val(p, "length", "units"))
    b.check("cloth: no page errors", p.errs() == [], p.errs())


VOLUMES = [("imperial", "gallons", "liters"), ("imperial", "quarts", "ccs"), ("imperial", "ounces", "ccs"),
           ("metric", "liters", "gallons"), ("metric", "ccs", "ounces")]
SIDES = [("5.9167", "imperial", "feet", "meters"), ("71", "imperial", "inches", "cm"),
         ("3", "metric", "meters", "feet"), ("180.34", "metric", "cm", "inches")]
SHOWN = ("resultPaint", "resultConverter", "resultReducer")


def paint(br, p):
    for page in ("awlgrip", "alexseal"):
        p.go("/%s.html" % page)
        shown = lambda: [p.text(i) for i in SHOWN]
        p.click('.mp-unit-btn[data-input="areaVolume"]')
        for system, unit, partner, number in [("imperial", "squareFootage", "squareMeters", "33.3"),
                                              ("metric", "squareMeters", "squareFootage", "12.5")] + [v + ("2.5",) for v in VOLUMES]:
            other = "metric" if system == "imperial" else "imperial"
            to(p, system); pick(p, "unitType", unit); put(p, "inputValue", number)
            before = shown()
            to(p, other)
            there, after = val(p, "inputValue", "unitType"), shown()
            to(p, system)
            b.check("%s %s %s goes to %s, the same amounts, and comes back as typed" % (page, number, unit, partner),
                    there[1] == partner and there[0] not in ("", number) and all(same(x, y) for x, y in zip(before, after))
                    and val(p, "inputValue", "unitType") == [number, unit], (there, before, after, val(p, "inputValue", "unitType")))
        to(p, "imperial"); pick(p, "unitType", "squareFootage"); put(p, "inputValue", "100")
        for system, unit, partner in VOLUMES:
            other = "metric" if system == "imperial" else "imperial"
            to(p, system); pick(p, "resultUnit", unit)
            to(p, other)
            there = val(p, "resultUnit")[0]
            to(p, system)
            b.check("%s answer in %s goes to %s and back" % (page, unit, partner), there == partner and val(p, "resultUnit")[0] == unit,
                    (there, val(p, "resultUnit")))
        p.click('.mp-unit-btn[data-input="lengthWidth"]')
        for number, system, unit, partner in SIDES:
            other = "metric" if system == "imperial" else "imperial"
            to(p, system); pick(p, "dimensionUnit", unit); put(p, "length", number); put(p, "width", number)
            before = shown()
            to(p, other)
            there, after = val(p, "length", "width", "dimensionUnit"), shown()
            to(p, system)
            b.check("%s sides of %s %s go to %s, the same amounts, and come back as typed" % (page, number, unit, partner),
                    there[2] == partner and there[0] == there[1] and there[0] != number and all(same(x, y) for x, y in zip(before, after))
                    and val(p, "length", "width", "dimensionUnit") == [number, number, unit], (there, before, after))
        to(p, "imperial"); pick(p, "dimensionUnit", "feet"); put(p, "length", "10"); put(p, "width", "5")
        to(p, "metric")
        b.check("%s 10 x 5 feet reads 3.048 x 1.524 meters" % page, val(p, "length", "width") == ["3.048", "1.524"], val(p, "length", "width"))
        put(p, "length", "4"); to(p, "imperial")
        b.check("%s a number edited in between counts" % page, val(p, "length", "width") == ["13.1234", "5"], val(p, "length", "width"))
        put(p, "length", ""); put(p, "width", "0")
        to(p, "metric")
        b.check("%s empty and zero stay as they are" % page, val(p, "length", "width", "dimensionUnit") == ["", "0", "meters"],
                val(p, "length", "width", "dimensionUnit"))
        b.check("%s: no page errors" % page, p.errs() == [], p.errs())


SECTIONS = {"cloth": cloth, "paint": paint}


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
