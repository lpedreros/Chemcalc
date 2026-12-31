"""Text contrast on the calculator result panels, and on selected text elsewhere on the pages.

    python tools/verify/contrast_check.py              check (exit 1 if anything is under its threshold)
    python tools/verify/contrast_check.py --values     also print every measured element with its ratio
    python tools/verify/contrast_check.py --noticed    also list other text under the threshold on every page (report only, never fails)
    python tools/verify/contrast_check.py --json FILE  write every measurement to FILE

Runs the real pages in headless Chrome/Edge at desktop (1280) and phone (375) widths, once signed out and once as a Pro
account on a fake Supabase client (nothing leaves the machine but the pages' CDN files). On the five calculators it walks
every product, unit system, method, input mode and accelerator, fills cost, Duratec, temperature and custom percentage,
feeds the Related Products block, and finally unhides whatever in the result panel is still hidden.

Thresholds: 4.5:1, or 3:1 for text 24 px and up (18.66 px and up when bold). The background is composited from the
element's ancestors; on a gradient the worst colour stop counts. Disabled controls are exempt and are not measured.
CHEMCALC_SITE points it at another tree. DevTools port 9375.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, os, sys, threading, time

import save_in_place_check as sip
from batch_1212_check import B8_DATA
from common import SITE

sip.PORT = 9375
CALCS = ("awlgrip", "alexseal", "clothcalc", "epifanespoly", "mekpcalc")
PAGES = sorted(p.stem for p in SITE.glob("*.html") if '<meta' in p.read_text(encoding="utf-8", errors="replace")[:600])
WIDTHS = (1280, 375)
# Text outside the result panels, found by a phrase it contains.
BATCH_TEXT = {"awlgrip": ["Picking a reducer:", "Roll/brush 2:1 base", "Last reviewed", "Temperature (", "It sets the reducer suggestion"], "clothcalc": [],
              "epifanespoly": ["by volume or by weight", "Enter the total amount needed", "volume or weight", "Last reviewed", "shows the scale weights"],
              "trello-setup": ["each task's hours and price", "Changed the estimate later?", "Your own notes stay"],
              "training": ["Training & Tele-Guiding"],
              "services": ["at your boat or over a video call", "See Training Options", "Central Florida and beyond", "I offer hands-on lessons", "Cape Canaveral to Ormond Beach"],
              "index": ["hands-on training sessions", "Cape Canaveral to Ormond Beach"], "contact": ["Training option", "Cape Canaveral to Ormond Beach"]}
# parts of a page measured whole, and the address a page is opened with
ROOTS = {"training": [".mp-hero", "main", "#helpModal"], "contact": ["#trainingField"]}
QUERY = {"contact": "?offer=game-plan"}
# every page whose lowest ratio is reported and can fail the run
REPORTED = CALCS + tuple(k for k in BATCH_TEXT if k not in CALCS)

MEASURE = r"""((rootSel, phrases, outside) => {
  const rgba = s => { const a = (s.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number); if (a.length < 4) a.push(1); return a; };
  const over = (c, bg) => bg.map((v, i) => c[i] * c[3] + v * (1 - c[3]));
  const lum = c => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const name = e => { if (e.id) return '#' + e.id; const own = e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).join('.') : '');
    let p = e.parentElement; while (p && !p.id && !(typeof p.className === 'string' && p.className.trim())) p = p.parentElement;
    return (p ? (p.id ? '#' + p.id : '.' + p.className.trim().split(/\s+/)[0]) + ' ' : '') + own; };
  let els;
  if (rootSel) els = [...document.querySelectorAll(rootSel + ', ' + rootSel + ' *')];
  else els = [...document.body.querySelectorAll('*')].filter(e => !outside || !e.closest('.mp-results-panel'));
  if (phrases.length) els = [...document.body.querySelectorAll('*')].filter(e => !['SCRIPT', 'STYLE'].includes(e.tagName) && phrases.some(p => e.textContent.includes(p) && ![...e.children].some(c => c.textContent.includes(p))))
      .map(e => e.closest('li, p, td') || e).flatMap(e => [e, ...e.querySelectorAll('*')]);
  const out = [];
  for (const e of els) {
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'OPTION', 'IFRAME', 'svg', 'path'].includes(e.tagName)) continue;
    let text = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ').trim(), color = null;
    if (e.tagName === 'SELECT') text = (e.options[e.selectedIndex] || {}).text || '';
    else if (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') {
      if (['hidden', 'checkbox', 'radio', 'range', 'file'].includes(e.type)) continue;
      text = e.value; if (!text && e.placeholder) { text = e.placeholder; color = getComputedStyle(e, '::placeholder').color; }
    }
    if (!text || e.closest(':disabled,[aria-disabled="true"],.sr-only')) continue;
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    if (!e.getClientRects().length || s.visibility !== 'visible' || r.width <= 1 || r.height <= 1) continue;
    const chain = []; for (let n = e; n; n = n.parentElement) chain.unshift(n);
    let bgs = [[255, 255, 255]], opacity = 1, image = false;
    for (const n of chain) {
      const c = getComputedStyle(n); opacity *= parseFloat(c.opacity);
      const col = rgba(c.backgroundColor); if (col[3] > 0) bgs = bgs.map(b => over(col, b));
      if (col[3] === 1) image = false;
      if (c.backgroundImage.includes('gradient')) { const stops = c.backgroundImage.match(/rgba?\([^)]*\)/g) || []; if (stops.length) bgs = stops.flatMap(st => bgs.map(b => over(rgba(st), b))).slice(0, 12); }
      else if (c.backgroundImage.includes('url(') && n !== e) image = true;
    }
    if (opacity === 0 || chain.some(n => n !== e && getComputedStyle(n).overflow === 'hidden' && n.clientHeight < 2)) continue;   // faded out, or inside a closed drawer
    const fgc = rgba(color || s.color); fgc[3] *= opacity;
    const worst = Math.min(...bgs.map(b => ratio(over(fgc, b), b)));
    const size = parseFloat(s.fontSize), bold = parseInt(s.fontWeight, 10) >= 700;
    out.push({ el: name(e), text: text.replace(/\s+/g, ' ').slice(0, 50), ratio: Math.floor(worst * 100) / 100, need: (size >= 24 || (size >= 18.66 && bold)) ? 3 : 4.5, size: size, image: image });
  }
  return out;
})"""

# Walk the next control each call: returns a label, or null when the list is used up.
CONTROLS = r"""(() => { const vis = e => e.getClientRects().length && !e.disabled;
  const fill = () => document.querySelectorAll('input[type=number]').forEach(i => { if (vis(i) && !i.value) { i.value = '10'; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); } });
  const set = (e, v) => { e.value = v; e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); };
  const buttons = () => [...document.querySelectorAll('.mp-unit-btn')];
  // the cloth page answers only once a mat and a surface are picked: a board that soaks, so the split is on screen too
  const mat = document.querySelector('select.material-type'), surface = document.getElementById('surface');
  if (mat && !mat.value) set(mat, 'csm_1.5');
  if (surface && !surface.value) set(surface, 'foam');
  const main = [...document.querySelectorAll('select.mp-select, select#resin-type, select#cloth-type')].filter(s => vis(s) && !s.closest('.mp-results-panel'));
  const steps = [];
  const press = () => buttons().forEach((b, i) => steps.push(() => { const x = buttons()[i]; if (x && !x.disabled) x.click(); fill(); }));
  // every option of the first list (the product) with every button under it; then every option of the other lists
  if (main.length) [...main[0].options].forEach(o => { steps.push(() => { set(main[0], o.value); fill(); }); press(); });
  main.slice(1).forEach(s => [...s.options].forEach(o => steps.push(() => { set(s, o.value); fill(); })));
  press();
  ['temperature', 'ambientTemp'].forEach(id => { const t = document.getElementById(id); if (t) ['40', '55', '75', '95', '110', '68'].forEach(v => steps.push(() => set(t, v))); });
  // Awlgrip: the temperature advice has notes that show only for some choices; put each on screen once
  const heat = document.getElementById('awlgripTemp');
  if (heat) {
    const choose = (id, v) => set(document.getElementById(id), v), method = m => { const b = document.querySelector('.mp-unit-btn[data-appmethod="' + m + '"]'); if (b && !b.disabled) b.click(); };
    steps.push(() => { const u = document.querySelector('.mp-unit-btn[data-system="imperial"]'); if (u) u.click(); choose('paintType', 'awlgrip'); method('spray'); set(heat, '95'); choose('reducerChoice', 'T0001'); fill(); });
    steps.push(() => set(heat, '110'));
    steps.push(() => { choose('paintType', '545primer'); method('roll'); set(heat, '40'); fill(); });
    steps.push(() => { choose('paintType', 'awlgriphdtclear'); set(heat, '95'); fill(); });
    steps.push(() => { method('spray'); set(heat, '77'); });
  }
  const cost = document.querySelector('#resin-cost, #resinCost, input[id*="ost"][type=number]'); if (cost) steps.push(() => set(cost, '80'));
  document.querySelectorAll('.mp-fields input[type=checkbox]:not([hidden]), input#usingDuratec').forEach(c => [1, 2].forEach(() => steps.push(() => { c.click(); fill(); })));
  const custom = document.getElementById('customPercentageSlider'); if (custom) ['1.0', '3.0', '2.0'].forEach(v => steps.push(() => set(custom, v)));
  window.__steps = steps; fill(); return steps.length; })()"""

REVEAL = r"""(() => { document.querySelectorAll('.mp-results-panel, .mp-results-panel *').forEach(e => { if (['SCRIPT', 'STYLE', 'SELECT', 'OPTION'].includes(e.tagName) || e.classList.contains('sr-only')) return;
  e.removeAttribute('hidden'); e.classList.remove('d-none'); if (getComputedStyle(e).display === 'none' && !(e.tagName === 'INPUT' && e.type === 'hidden')) e.style.setProperty('display', 'block', 'important'); }); return 1; })()"""

STILL = "(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}'; document.head.appendChild(s); return 1; })()"


def main():
    noticed = "--noticed" in sys.argv
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    seen, other = {}, {}

    def keep(store, page, width, state, rows):
        for m in rows or []:
            k = (page, width, m["el"], m["text"][:30])
            if k not in store or m["ratio"] < store[k]["ratio"]:
                store[k] = dict(m, page=page, width=width, state=state)

    try:
        for state in ("signed out", "Pro"):
            br = sip.Browser(width=1280, height=900)
            try:
                br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": ["*google-analytics*", "*googletagmanager*", "*doubleclick*", "*googlesyndication*", "*connect.facebook*"]})
                cfg = {"user": sip.USER if state == "Pro" else None, "profile": sip.PRO if state == "Pro" else None, "rows": [], "data": {}, "dup": None}
                pages = PAGES if noticed else REPORTED
                for width in WIDTHS:
                    first = True
                    for page in pages:
                        url = "%s/%s.html%s" % (base, page, QUERY.get(page, ""))
                        br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": width < 768})
                        if first and width == WIDTHS[0]:
                            br.open(url, sip.FAKE % json.dumps(cfg))
                        else:
                            br.ws.call("Page.navigate", {"url": url}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.6)
                        first = False
                        br.ev(STILL)
                        if page in CALCS:
                            br.ev("(() => { const d = %s; Object.keys(d).forEach(k => { affiliateLinksData[k] = { id: k, name: 'Link ' + k, url: 'https://example.invalid/' + k, tags: d[k], grit: null }; }); window.dispatchEvent(new CustomEvent('affiliateLinksReady', { detail: {} })); return 1; })()" % json.dumps(B8_DATA))
                            count = br.ev(CONTROLS)
                            panel = MEASURE + "('.mp-results-panel', [], false)"
                            for i in range(count + 1):
                                if i:
                                    br.ev("window.__steps[%d]()" % (i - 1)); time.sleep(0.04)
                                keep(seen, page, width, state, br.ev(panel))
                            if page == "awlgrip":
                                keep(seen, page, width, state, br.ev(MEASURE + "('#awlgripTemp', [], false)"))
                        if BATCH_TEXT.get(page):
                            # measured: the How to Use card, the byline, the Help dialog and the Pro quick reference
                            br.ev("(() => { const h = document.getElementById('helpModal'); if (h) { h.style.display = 'flex'; h.querySelectorAll('.help-modal-section').forEach(s => s.style.display = 'block'); } return 1; })()")
                            keep(seen, page, width, state, br.ev(MEASURE + "(null, %s, false)" % json.dumps(BATCH_TEXT[page])))
                            for root in ROOTS.get(page, []):
                                keep(seen, page, width, state, br.ev(MEASURE + "(%s, [], false)" % json.dumps(root)))
                            br.ev("(() => { const h = document.getElementById('helpModal'); if (h) h.style.display = 'none'; return 1; })()")
                        if noticed:
                            keep(other, page, width, state, br.ev(MEASURE + "(null, [], true)"))
                        if page in CALCS:
                            br.ev(REVEAL); time.sleep(0.1)
                            keep(seen, page, width, state + ", all revealed", br.ev(MEASURE + "('.mp-results-panel', [], false)"))
            finally:
                br.close()
    finally:
        srv.shutdown()

    rows = sorted(seen.values(), key=lambda m: (m["page"], m["el"], m["width"]))
    bad = [m for m in rows if m["ratio"] < m["need"] and not m["image"]]
    if "--values" in sys.argv:
        for m in rows:
            print("  %-12s %4d %6.2f (needs %s) %s  %r" % (m["page"], m["width"], m["ratio"], m["need"], m["el"], m["text"]))
    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as f:
            json.dump({"measured": rows, "outside": sorted(other.values(), key=lambda m: (m["page"], m["el"], m["width"]))}, f, indent=1)
    if noticed:
        low = {}
        for m in other.values():
            if m["ratio"] < m["need"] and not m["image"] and not (m["page"] in CALCS and any(p in m["text"] for p in BATCH_TEXT.get(m["page"], []))):
                low.setdefault((m["el"], m["ratio"]), set()).add(m["page"])
        print("Noticed (outside the result panels, report only):")
        for (el, r), pages in sorted(low.items(), key=lambda x: x[0][1]):
            print("  %.2f  %s  [%s]" % (r, el, ", ".join(sorted(pages))))
    for page in REPORTED:
        for width in WIDTHS:
            mine = [m for m in rows if m["page"] == page and m["width"] == width]
            fails = [m for m in bad if m["page"] == page and m["width"] == width]
            print("%s  %s at %d px: %d text elements, lowest %.2f:1%s" % ("FAIL" if fails or not mine else "PASS", page, width, len(mine),
                  min((m["ratio"] for m in mine), default=0), "".join("\n        %.2f (needs %s) %s %r" % (m["ratio"], m["need"], m["el"], m["text"]) for m in fails)))
    total = len(REPORTED) * len(WIDTHS)
    ok = sum(1 for page in REPORTED for width in WIDTHS if any(m["page"] == page and m["width"] == width for m in rows) and not any(m["page"] == page and m["width"] == width for m in bad))
    print("%d of %d checks passed" % (ok, total))
    sys.exit(0 if ok == total else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
