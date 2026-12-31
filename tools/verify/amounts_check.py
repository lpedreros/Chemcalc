"""What the calculators work out, compared with the recorded values.

    python tools/verify/amounts_check.py             compare (exit 1 on any difference)
    python tools/verify/amounts_check.py --capture   rewrite tools/verify/amounts_baseline.json from the site under test

Drives the real pages in headless Chrome/Edge (every outside host blocked) over a matrix of inputs and reads only the
computed figures, never the labels: Awlgrip every product, method, system, unit and result unit, with waste, reducer
percent and accelerator; Epifanes every product, method, volume unit and area unit; the cloth calculator and MEKP over a
temperature sweep in °F and °C, including what the °F/°C switch turns a typed temperature into. The cloth calculator also
runs the rows of TABLE, with the board counted, against the figures written beside them. CHEMCALC_SITE points it at another
tree. --only awlgrip,mekpcalc runs some pages. DevTools port 9379.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, sys, threading, time
from pathlib import Path

import save_in_place_check as sip

sip.PORT = 9379
BASELINE = Path(__file__).resolve().parent / "amounts_baseline.json"
BLOCK = ["*supabase.co*", "*google-analytics*", "*analytics.google*", "*googletagmanager*", "*doubleclick*", "*googlesyndication*", "*facebook*", "*paypal*", "*ampproject*", "*ipapi.co*", "*botpress*"]

LIB = r"""
const $ = s => document.querySelector(s);
const set = (id, v) => { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = v; else e.value = v;
  e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); };
const click = s => { const b = $(s); if (b && !b.disabled) { b.click(); return true; } return false; };
const opts = id => [...document.getElementById(id).options].map(o => o.value);
const shown = e => !!e && getComputedStyle(e).display !== 'none' && !e.closest('[style*="display: none"]');
const txt = id => { const e = document.getElementById(id); return shown(e) ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
const all = s => [...document.querySelectorAll(s)].filter(shown).map(e => e.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ');
const out = {};
"""

DRIVERS = {
    "awlgrip": r"""
const read = () => [txt('resultPaint'), txt('resultConverter'), txt('resultReducer'), txt('resultAccelerator'), txt('resultBasis'), txt('resultCoverage')].join(' | ');
for (const system of ['imperial', 'metric']) {
  click('.mp-unit-btn[data-system=' + system + ']');
  for (const paint of opts('paintType')) {
    set('paintType', paint);
    for (const method of ['spray', 'roll']) {
      if (!click('.mp-unit-btn[data-appmethod=' + method + ']') && method === 'roll') continue;
      const key = [system, paint, method].join(' ');
      click('.mp-unit-btn[data-input=areaVolume]');
      for (const unit of opts('unitType')) {
        set('unitType', unit);
        const area = unit.startsWith('square');
        set('inputValue', area ? '100' : '3');
        for (const ru of area ? opts('resultUnit') : ['-']) {
          if (area) set('resultUnit', ru);
          out[key + ' ' + unit + ' ' + ru] = read();
          if (area) { const w = document.getElementById('wastePercent').value; set('wastePercent', '0'); out[key + ' ' + unit + ' ' + ru + ' waste0'] = read(); set('wastePercent', w); }
        }
      }
      click('.mp-unit-btn[data-input=lengthWidth]'); set('length', '12'); set('width', '4');
      out[key + ' lengthxwidth'] = read();
      click('.mp-unit-btn[data-input=areaVolume]'); set('unitType', opts('unitType')[1]); set('inputValue', '2');
      if (paint === 'awlcraft2000') for (const pc of ['15', '25', '33']) { set('reducerPercent', pc); out[key + ' reducer ' + pc] = read(); }
      for (const a of ['x98', 'x138']) if (click('.mp-unit-btn[data-accelerator=' + a + ']')) out[key + ' accelerator ' + a] = read();
    }
  }
}
""",
    "epifanespoly": r"""
const read = () => all('#resultTotal, #resultBase, #resultHardener, #resultThinner') + ' / ' + txt('resultTotalLabel') + ' / ' + txt('epifanesCoverageNote');
for (const product of opts('epifanesProduct')) {
  set('epifanesProduct', product);
  for (const method of ['brush', 'spray']) {
    if (!click('.mp-unit-btn[data-method=' + method + ']') && document.getElementById('epifanesMethod').value !== method) continue;
    click('.mp-unit-btn[data-input-mode=volume]');
    for (const unit of ['ccs', 'ounces', 'liters', 'quarts', 'gallons']) {
      if (!opts('volumeUnit').includes(unit)) continue;
      set('volumeUnit', unit);
      for (const v of ['1', '750']) { set('totalVolume', v); out[[product, method, 'volume', unit, v].join(' ')] = read(); }
    }
    click('.mp-unit-btn[data-input-mode=area]');
    for (const au of opts('epifanesAreaUnit')) {
      set('epifanesAreaUnit', au);
      for (const unit of ['ccs', 'ounces', 'liters', 'quarts', 'gallons']) {
        if (!opts('volumeUnit').includes(unit)) continue;
        set('volumeUnit', unit);
        for (const w of ['0', '10']) { set('epifanesArea', '100'); set('epifanesWaste', w); out[[product, method, 'area', au, unit, w].join(' ')] = read(); }
      }
      set('epifanesWaste', '0');
    }
  }
}
""",
    "clothcalc": r"""
const read = () => all('.mp-results-panel .mp-compare-value, .mp-results-panel .cloth-result-hero, .mp-results-panel .cloth-result-sub') + ' / ' + all('.mp-advisory');
const TEMPS = { fahrenheit: ['40', '50', '59', '65', '68', '75', '85', '90', '95', '100'], celsius: ['5', '10', '15', '18.5', '20', '24', '30', '35', '38'] };
// the picks the answer waits for: the lightest mat, one area, a surface nothing soaks into
set('material-type-1', 'csm_0.75'); set('area-count', '1'); set('surface', 'cured');
for (const system of ['imperial', 'metric']) {
  click('.mp-unit-btn[data-system=' + system + ']');
  for (const resin of opts('resin-type')) {
    set('resin-type', resin);
    for (const tu of ['fahrenheit', 'celsius']) {
      click('.mp-unit-btn[data-tempunit=' + tu + ']');
      for (const t of TEMPS[tu]) {
        set('temperature', t); set('length', '48'); set('width', '24');
        out[[system, resin, tu, t].join(' ')] = read();
      }
    }
  }
}
for (const start of ['68', '40', '77.5', '95']) {
  click('.mp-unit-btn[data-tempunit=fahrenheit]'); set('temperature', start);
  click('.mp-unit-btn[data-tempunit=celsius]'); const c = document.getElementById('temperature').value;
  click('.mp-unit-btn[data-tempunit=fahrenheit]'); out['switch ' + start] = c + ' -> ' + document.getElementById('temperature').value;
}
""",
    "mekpcalc": r"""
const read = () => all('.mp-results-panel .mp-compare-value, .mp-results-panel .mp-result-value, .mp-results-panel .mp-compare-value-sub') + ' / ' + all('.mp-advisory');
const TEMPS = { fahrenheit: ['40', '55', '60', '63', '65', '70', '75', '80', '85', '90', '95', '105'], celsius: ['4', '13', '16', '18', '21', '24', '29', '32', '35', '41'] };
for (const system of ['imperial', 'metric']) {
  click('.mp-unit-btn[data-system=' + system + ']');
  for (const tu of ['fahrenheit', 'celsius']) {
    click('.mp-unit-btn[data-unit=' + tu + ']');
    for (const duratec of [false, true]) {
      set('usingDuratec', duratec);
      for (const t of TEMPS[tu]) {
        set('ambientTemp', t); set('resinVolume', '1');
        out[[system, tu, duratec, t].join(' ')] = read();
      }
    }
  }
}
for (const start of ['68', '40', '77.5', '95']) {
  click('.mp-unit-btn[data-unit=fahrenheit]'); set('ambientTemp', start);
  click('.mp-unit-btn[data-unit=celsius]'); const c = document.getElementById('ambientTemp').value;
  click('.mp-unit-btn[data-unit=fahrenheit]'); out['switch ' + start] = c + ' -> ' + document.getElementById('ambientTemp').value;
}
""",
}


# The cloth page with 71 x 48 in at 68 F: what is entered, then the fluid ounces of the mat and cloth, of the board soak, of
# all the resin and of the total shown (hardener included for epoxy 5:1), and the MEKP in mL (none for epoxy).
TABLE = [
    (1, ["csm_0.75"], "cured", 1, "polyester", None, None, "46.41", "46.41", "27.4"),
    (1, ["csm_1.5", "csm_1.5"], "cured", 1, "polyester", None, None, "185.62", "185.62", "109.8"),
    (1, ["csm_1.5", "csm_1.5"], "foam", 1, "polyester", "185.62", "20.28", "205.90", "205.90", "121.8"),
    (2, ["csm_1.5"], "foam", 1, "polyester", "185.62", "40.55", "226.17", "226.17", "133.8"),
    (2, ["csm_1.5"], "foam", 2, "polyester", "185.62", "81.11", "266.73", "266.73", "157.8"),
    (1, ["csm_1.5"], "plywood", 1, "polyester", "92.81", "61.87", "154.68", "154.68", "91.5"),
    (1, ["csm_1.5"], "plywood", 1, "epoxy", "75.62", "8.59", "84.21", "101.06", None),
]

# One row entered and read back. For epoxy a pot's resin is the figure beside "resin" under it, and all the resin is the
# first figure of the Resin : Hardener box.
ROW = r"""
const [areas, mats, surface, sides, resin] = %s;
while (document.querySelectorAll('.layer').length > mats.length) [...document.querySelectorAll('.remove-layer-btn')].pop().click();
while (document.querySelectorAll('.layer').length < mats.length) click('#add-layer-btn');
set('result-volume-unit', 'floz'); set('resin-type', resin); set('length', '71'); set('width', '48'); set('area-count', String(areas));
mats.forEach((m, i) => { const s = document.querySelectorAll('select.material-type')[i]; s.value = m; s.dispatchEvent(new Event('change', {bubbles: true})); });
set('surface', surface); click('.mp-unit-btn[data-sides="' + sides + '"]');
const first = s => (s.match(/[0-9.]+(?= fl oz)/) || [null])[0];
const pot = id => { const e = document.getElementById(id); if (!shown(e)) return null;
  return resin === 'epoxy' ? first(e.lastChild.textContent) : first(e.firstChild.textContent); };
const hero = first(txt('resin-volume'));
return [pot('split-cloth'), pot('split-board'), resin === 'epoxy' ? first(txt('hardener-amount')) : hero, hero,
        resin === 'epoxy' ? null : txt('mekp-ccs').replace(' mL', '')];
"""


def table(rows):
    """[(row, figures read)] for TABLE, each on the same page."""
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    br = sip.Browser(width=1280, height=900)
    try:
        br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
        br.ws.call("Page.navigate", {"url": "%s/clothcalc.html" % base}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.2)
        return [(row, br.ev("(() => {%s%s })()" % (LIB, ROW % json.dumps(row[:5])))) for row in rows]
    finally:
        br.close(); srv.shutdown()


def run(pages):
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    br = sip.Browser(width=1280, height=900)
    got = {}
    try:
        br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
        for page in pages:
            br.ws.call("Page.navigate", {"url": "%s/%s.html" % (base, page)}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.2)
            got[page] = br.ev("(() => {%s%s\nreturn out; })()" % (LIB, DRIVERS[page]))
    finally:
        br.close(); srv.shutdown()
    return got


def main():
    pages = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else list(DRIVERS)
    got = run(pages)
    if "--capture" in sys.argv:
        BASELINE.write_text(json.dumps(got, indent=0, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
        for page in pages:
            print("%s: %d rows, %d with a figure" % (page, len(got[page]), sum(any(c.isdigit() for c in v) for v in got[page].values())))
        return 0
    want = json.loads(BASELINE.read_text(encoding="utf-8"))
    passed = 0
    for page in pages:
        a, b = want[page], got.get(page) or {}
        diff = sorted(k for k in set(a) | set(b) if a.get(k) != b.get(k))
        passed += not diff
        print("%s  %s: %d rows identical to the recorded ones" % ("PASS" if not diff else "FAIL", page, len(a) - len(diff)))
        for k in diff[:4]:
            print("        %s\n          was %s\n          now %s" % (k, str(a.get(k))[:160], str(b.get(k))[:160]))
        if len(diff) > 4:
            print("        ...%d rows differ" % len(diff))
    total = len(pages)
    if "clothcalc" in pages:
        for row, read in table(TABLE):
            good = read == list(row[5:])
            passed += good; total += 1
            print("%s  clothcalc %d area, %s, %s %s side %s: mat %s, board %s, resin %s, shown %s, MEKP %s%s"
                  % ("PASS" if good else "FAIL", row[0], "+".join(row[1]), row[2], row[3], row[4], *read,
                     "" if good else "  (expected %s)" % (list(row[5:]),)))
    print("%d of %d checks passed" % (passed, total))
    return 0 if passed == total else 1


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    sys.exit(main())
