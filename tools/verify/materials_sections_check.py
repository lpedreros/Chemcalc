"""Related Products on the five calculators: sections that open and close (material-selection.js).

    python tools/verify/materials_sections_check.py            the checks
    python tools/verify/materials_sections_check.py --record   rewrite materials_sections_baseline.json from the pages as they are

The baseline holds, per page, product and method, the products the page lists and their order. The pages run in headless Chrome against
a stand-in database that holds a row for every product key the scripts name; nothing leaves the machine. CHEMCALC_SITE points the check
at another tree.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, pathlib, threading, time

import affiliate_links_check as links_check
import batch_1212_check as b
import save_in_place_check as sip

sip.PORT = 9388
BLOCK = [x for x in b.BLOCK if "supabase.co" not in x] + ["*supabase.co*", "*ipapi.co*", "*botpress*", "*example.invalid*"]
BASELINE = pathlib.Path(__file__).with_name("materials_sections_baseline.json")
HINT = "Open a section to find the materials you need."
REL = "noopener noreferrer sponsored"

# page -> (the product list, or None; the method buttons, or ())
PICKS = {"clothcalc": ("resin-type", ()), "awlgrip": ("paintType", ("roll", "spray")), "alexseal": ("alexsealProduct", ("brush", "spray")),
         "mekpcalc": (None, ()), "epifanespoly": ("epifanesProduct", ())}

# Every link in the list, in the order drawn, with the heading it stands under (null in a flat list).
LISTED = r"""(() => { const list = document.getElementById('affiliateLinksList'), out = []; let heading = null;
  const walk = e => { for (const c of e.children) {
    if (c.classList.contains('mp-affiliate-section-heading')) heading = c.textContent.trim();
    else if (c.classList.contains('mp-affiliate-section')) { heading = c.querySelector('.mp-affiliate-section-name').textContent; walk(c.querySelector('ul')); }
    else { const a = c.querySelector('a'); if (a) out.push([heading, a.getAttribute('href').split('/').pop(), a.target, a.rel, a.textContent]); } } };
  walk(list); return out; })()"""

STATE = r"""(() => { const box = document.getElementById('affiliateLinksContainer'), list = document.getElementById('affiliateLinksList');
  const seen = e => !!e && e.getClientRects().length > 0;
  const sections = [...list.querySelectorAll(':scope > .mp-affiliate-section')].map(s => { const t = s.querySelector('button'), u = s.querySelector('ul');
    return { name: t.getAttribute('data-section'), open: t.getAttribute('aria-expanded') === 'true', hidden: u.hidden, controls: t.getAttribute('aria-controls') === u.id,
      count: parseInt(t.querySelector('.mp-affiliate-count').textContent, 10), links: u.querySelectorAll('li a').length, seen: [...u.querySelectorAll('a')].filter(seen).length,
      height: t.getBoundingClientRect().height, arrow: !!t.querySelector('svg[aria-hidden="true"]'), type: t.type, label: t.textContent.replace(/\s+/g, ' ').trim() }; });
  const hint = box.querySelector('.mp-affiliate-hint'), note = box.querySelector('.affiliate-disclosure-inline'), kits = document.querySelector('.mp-kits-bridge');
  return { shown: seen(box), sections: sections, hint: seen(hint) ? hint.textContent : null,
    note: seen(note) && !!(list.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING), kits: kits ? seen(kits) : null,
    focus: document.activeElement && list.contains(document.activeElement) ? (document.activeElement.getAttribute('data-section') || document.activeElement.textContent) : null }; })()"""


def fill(p, page):
    if page == "clothcalc":
        p.setv("material-type-1", "csm_1.5", ("change",)); p.setv("surface", "foam", ("change",))
        p.setv("length", "71"); p.setv("width", "48")
    elif page in ("awlgrip", "alexseal"):
        p.click('.mp-unit-btn[data-input="areaVolume"]'); p.setv("inputValue", "100")
    elif page == "mekpcalc":
        p.setv("resinVolume", "32"); p.setv("ambientTemp", "72")
    else:
        p.click('.mp-unit-btn[data-input-mode="volume"]'); p.setv("volumeUnit", "ccs", ("change",)); p.setv("totalVolume", "750")
    time.sleep(0.3)


def amount(p, page, value):
    p.setv({"clothcalc": "length", "awlgrip": "inputValue", "alexseal": "inputValue", "mekpcalc": "resinVolume", "epifanespoly": "totalVolume"}[page], value)
    time.sleep(0.3)


def start(br, p, page, rows, width=1440):
    br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": width < 768})
    cfg = {"user": None, "profile": None, "rows": [], "data": {}, "dup": None}
    br.open(p.base + "/%s.html" % page, sip.FAKE % json.dumps(cfg) + links_check.LIST % (json.dumps("prompt"), json.dumps(rows)))
    time.sleep(1.0)
    fill(p, page)


def combos(p, page):
    """Put each product and method on screen in turn; yields its name."""
    select, methods = PICKS[page]
    values = p.ev("[...document.getElementById('%s').options].map(o => o.value)" % select) if select else [None]
    for value in values:
        for method in methods or (None,):
            if value is not None:
                p.setv(select, value, ("change",))
            if method:
                p.click('.mp-unit-btn[data-appmethod="%s"]' % method)
            time.sleep(0.2)
            yield " ".join(x for x in (value, method) if x) or "the only one"


def record(p, page):
    return {name: [[row[0], row[1]] for row in p.ev(LISTED)] for name in combos(p, page)}


def same_products(page, name, listed, before):
    """The grouped pages list the same products under the same headings in the same order. A page whose list was flat lists the same
    products, each section keeping the order the flat list had."""
    now = [[row[0], row[1]] for row in listed]
    if all(heading is not None for heading, _ in before):
        return now == before
    flat = [key for _, key in before]
    if sorted(key for _, key in now) != sorted(flat):
        return False
    return all(at == sorted(at) for at in ([flat.index(key) for heading, key in now if heading == section] for section in {h for h, _ in now}))


def section(listing, name):
    return next((s for s in listing["sections"] if s["name"] == name), None)


def press(br, key, code, number, text):
    for kind in ("keyDown", "keyUp"):
        event = {"type": kind, "key": key, "code": code, "windowsVirtualKeyCode": number}
        if kind == "keyDown":
            event["text"] = text
        br.ws.call("Input.dispatchKeyEvent", event)
    time.sleep(0.2)


def page_checks(br, p, page, rows, baseline):
    start(br, p, page, rows)
    st = p.ev(STATE)
    b.check("%s: Related Products is drawn, with the line under the heading" % page, st["shown"] and st["hint"] == HINT and len(st["sections"]) >= 2, st)
    b.check("%s: every section starts closed, no link showing" % page,
            all(not s["open"] and s["hidden"] and not s["seen"] for s in st["sections"]), st["sections"])
    b.check("%s: each heading counts its links, and no section is empty" % page,
            all(s["count"] == s["links"] and s["links"] >= 1 for s in st["sections"]), [(s["name"], s["count"], s["links"]) for s in st["sections"]])
    b.check("%s: each heading is a button at least 44 px high, with an arrow, that names what it controls" % page,
            all(s["type"] == "button" and s["height"] >= 44 and s["arrow"] and s["controls"] for s in st["sections"]), st["sections"])
    b.check("%s: the Amazon line stays under the sections%s" % (page, ", and the kit list line" if st["kits"] is not None else ""),
            st["note"] and st["kits"] is not False, st)

    first, second = st["sections"][0]["name"], st["sections"][1]["name"]
    toggle = lambda name: "document.querySelector('#affiliateLinksList button[data-section=\"%s\"]')" % name
    p.ev(toggle(first) + ".focus(), 1")
    press(br, "Enter", "Enter", 13, "\r")
    opened = section(p.ev(STATE), first)
    press(br, " ", "Space", 32, " ")
    closed = section(p.ev(STATE), first)
    press(br, "Enter", "Enter", 13, "\r")
    b.check("%s: Enter opens a section and Space closes it" % page, opened["open"] and opened["seen"] == opened["links"] and not closed["open"] and not closed["seen"], (opened, closed))
    p.ev(toggle(second) + ".click(), 1"); time.sleep(0.2)
    st = p.ev(STATE)
    b.check("%s: more than one section can be open" % page, section(st, first)["open"] and section(st, second)["open"], st["sections"])
    p.ev(toggle(second) + ".click(), 1")

    p.ev(toggle(first) + ".focus({preventScroll: true}), window.__toggle = " + toggle(first) + ", window.scrollTo(0, 600), 1"); time.sleep(0.2)
    at = p.ev("window.scrollY")
    amount(p, page, "55")
    st = p.ev(STATE)
    b.check("%s: after a changed amount the section is still open, the others closed" % page,
            section(st, first)["open"] and section(st, first)["seen"] >= 1 and all(not s["open"] for s in st["sections"] if s["name"] != first), st["sections"])
    b.check("%s: after a changed amount the focus is where it was and the page has not moved" % page,
            st["focus"] == first and p.ev("window.scrollY") == at, (st["focus"], at, p.ev("window.scrollY")))

    metric = '.mp-unit-btn[data-system="metric"]'
    if p.ev("!!document.querySelector('%s')" % metric):
        p.click(metric); time.sleep(0.3)
        st = p.ev(STATE)
        b.check("%s: still open after a change of units" % page, section(st, first)["open"], st["sections"])
        p.click('.mp-unit-btn[data-system="imperial"]'); time.sleep(0.2)

    amount(p, page, "")
    amount(p, page, "64")
    st = p.ev(STATE)
    b.check("%s: still open after the amount is emptied and typed again" % page, st["shown"] and section(st, first)["open"], st["sections"])

    wrong, attributes, redrawn = [], [], []
    seen_combos = []
    for name in combos(p, page):
        seen_combos.append(name)
        listed, st = p.ev(LISTED), p.ev(STATE)
        before = baseline[page].get(name)
        if before is None or not same_products(page, name, listed, before):
            wrong.append((name, [row[1] for row in listed], [row[1] for row in before or []]))
        attributes += [row for row in listed if row[2] != "_blank" or row[3] != REL or row[4] != "Product " + row[1]]
        if section(st, first) and not section(st, first)["open"]:
            redrawn.append((name, st["sections"]))
    b.check("%s: the same products as recorded, for every product and method (%d)" % (page, len(seen_combos)), not wrong and seen_combos == list(baseline[page]), wrong[:2])
    b.check("%s: every link opens in its own tab, marked sponsored, under its own name" % page, not attributes, attributes[:3])
    b.check("%s: the opened section stays open through every product and method that has it" % page, not redrawn, redrawn[:2])

    # a rebuilt list gives the focus back: the list is drawn again from other rows while the focus is on a heading
    if page != "epifanespoly":
        held = p.ev(STATE)["sections"][0]["name"]
        if not section(p.ev(STATE), held)["open"]:
            p.ev(toggle(held) + ".click(), 1")
        p.ev(toggle(held) + ".focus(), window.__toggle = " + toggle(held) + ", 1")
        p.ev("(() => { Object.keys(affiliateLinksData).forEach(k => { affiliateLinksData[k].name += ' (new)'; }); return 1; })()")
        amount(p, page, "70")
        select, methods = PICKS[page]
        if select:
            p.ev("(() => { const e = document.getElementById('%s'); e.dispatchEvent(new Event('change', {bubbles: true})); return 1; })()" % select)
        time.sleep(0.3)
        st = p.ev(STATE)
        b.check("%s: a list that is rebuilt keeps the section open and gives the focus back to its heading" % page,
                p.ev("window.__toggle !== " + toggle(held)) and st["focus"] == held and section(st, held)["open"], (st["focus"], st["sections"]))

    # a click on a link inside a section is counted in the stand-in database
    link = "#affiliateLinksList .mp-affiliate-sublist:not([hidden]) a"
    href, text = p.ev("(() => { const a = document.querySelector('%s'); return [a.href, a.textContent]; })()" % link)
    p.ev("window.addEventListener('click', e => e.preventDefault()), window.__mock.calls.length = 0, 1")
    p.click(link); time.sleep(0.6)
    counted = p.ev("window.__mock.calls.filter(c => c.table === 'affiliate_clicks' && c.op === 'insert').map(c => c.payload)")
    b.check("%s: a click on a link inside a section is counted once" % page,
            len(counted) == 1 and counted[0]["product_url"] == href and counted[0]["product_name"] == text.strip(), (href, counted))

    br.ws.call("Emulation.setEmulatedMedia", {"media": "print"}); time.sleep(0.2)
    b.check("%s: nothing of Related Products on the printed sheet" % page,
            p.ev("document.getElementById('affiliateLinksContainer').getClientRects().length === 0"))
    br.ws.call("Emulation.setEmulatedMedia", {"media": ""})
    errors = [e for e in p.errs() if "Affiliate" not in e]
    b.check("%s: no page errors" % page, not errors, errors[:3])


def shared_checks(br, p, rows):
    start(br, p, "clothcalc", rows, 390)
    st = p.ev(STATE)
    b.check("phone width: each heading is at least 44 px high", st["sections"] and all(s["height"] >= 44 for s in st["sections"]), st["sections"])
    drawn = p.ev(r"""(() => { affiliateLinksData.no_link_row = { id: 'x', name: 'No link', url: '', tags: ['ppe'], grit: null };
      affiliateLinksData.good_row = { id: 'y', name: 'Good', url: 'https://example.invalid/good_row', tags: ['mixing'], grit: null };
      const list = document.createElement('ul'); document.body.appendChild(list);
      const some = renderGroupedMaterialLinks(list, ['no_link_row', 'good_row'], [], ['PPE', 'Mixing']);
      const names = [...list.querySelectorAll('button')].map(b => b.getAttribute('data-section'));
      const none = renderGroupedMaterialLinks(list, ['no_link_row'], [], ['PPE']);
      const left = list.children.length; list.remove();
      return { some: some, names: names, none: none, left: left }; })()""")
    b.check("a group without a working link is not drawn, and a list with none draws nothing",
            drawn == {"some": True, "names": ["Mixing"], "none": False, "left": 0}, drawn)


def main():
    recording = "--record" in sys.argv
    rows = links_check.rows()
    baseline = {} if recording else json.loads(BASELINE.read_text(encoding="utf-8"))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for name in list(PICKS) + ([] if recording else ["shared"]):
            br = sip.Browser(width=1440, height=900)
            try:
                br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": BLOCK})
                p = b.Page(br, base)
                if recording:
                    start(br, p, name, rows)
                    baseline[name] = record(p, name)
                elif name == "shared":
                    shared_checks(br, p, rows)
                else:
                    page_checks(br, p, name, rows, baseline)
            except Exception as e:
                b.check("%s ran to the end" % name, False, str(e)[-500:])
            finally:
                br.close()
    finally:
        srv.shutdown()
    if recording:
        BASELINE.write_text(json.dumps(baseline, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
        print("recorded", {page: len(combos_) for page, combos_ in baseline.items()})
        sys.exit(0 if not b.results else 1)
    print("%d of %d checks passed" % (sum(b.results), len(b.results)))
    sys.exit(0 if b.results and all(b.results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
