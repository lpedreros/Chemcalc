"""Lettering Creator checks: the real testing/lettering.html runs in headless Chrome/Edge. Nothing is ever sent to
formspree.io: the browser blocks that host, every submit is cancelled in the page, and the check reads new FormData(form).

    python tools/verify/lettering_check.py                        every section
    python tools/verify/lettering_check.py --only sizes,links     some sections

sizes     every design in lettering_expected.json: width, height and capital-letter height within 0.5 percent, the price,
          the price line, the ZIP note and the button (one $5 step is accepted when the sizes are within 0.5 percent,
          and is printed)
spacing   the same designs in a browser whose canvas has no letterSpacing setting
sent      the fields sent for a shipped order, an install, a shipping quote and other lettering; the required fields
links     a design link opens the same design, for all four pieces; a link holds no contact details
old       design links made by an earlier build of the page open the same designs
driving   the ZIP code: in the install area, outside it, not finished and shipped; the field sent for each
films     the film each color of an order is cut from
blocked   a color a design of more than one color is not offered in: the order buttons are off and say why
hostile   damaged and edited links; the saved design; contact details are not stored
fonts     a character the font does not have, in each of the 16 fonts; empty text; a font file that does not load
question  the question between cut and printed vinyl, both ways
layout    phone, tablet and desktop sizes: preview and order button in view down the six steps, never two previews,
          no sideways scroll, no console errors, contrast and keyboard; the floating buttons cover no preview,
          price or order button
page      button labels, page head, the menu item, and no other link to the page
access    text contrast 4.5:1 or better; keyboard: every control takes focus and is not left under the bar, the
          windows hold the focus and hand it back

Stdlib only. Needs Chrome or Edge (CHEMCALC_BROWSER overrides the path). CHEMCALC_SITE points it at another tree.
Serves the site folder itself; DevTools port 9379. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import base64, http.server, json, re, threading, time
from pathlib import Path

from common import SITE
import save_in_place_check as sip

sip.PORT = 9379
HERE = Path(__file__).resolve().parent
EXPECTED = json.loads((HERE / "lettering_expected.json").read_text(encoding="utf-8"))
BLOCK = ["*formspree.io*", "*supabase.co*", "*google-analytics*", "*analytics.google*", "*googletagmanager*", "*doubleclick*",
         "*googlesyndication*", "*facebook*", "*paypal*", "*ampproject*", "*chemcalc.co*"]
TITLE = "Lettering Creator: Boat Names, Registration Numbers and Vinyl Lettering | ChemCalc"
DESCRIPTION = "Design boat names, registration numbers and vinyl lettering online. Pick a font, vinyl and colors, see the size and price, and send us your design."
ADDRESS = "https://chemcalc.co/lettering.html"

# For each font, the characters of PROBE that its file does not hold, from the font list of the reference pack.
PROBE = "éñüçøłžßœŒ€£¢°½×©’“”–—•…™ΩЖ✓★♥⚓→№Δπ√∞"
MOST = "łžΩЖ✓★♥⚓→№Δπ√∞"
NOT_IN = {name: MOST for name in ("Anton", "Bebas Neue", "Russo One", "Oswald", "Playfair Display", "Lobster", "Pacifico",
                                  "Great Vibes", "Archivo Black", "Racing Sans One", "Alfa Slab One", "Pirata One", "Cinzel",
                                  "Yellowtail", "Kaushan Script")}
NOT_IN["Oleo Script"] = "łž…™ΩЖ✓★♥⚓→№Δπ√∞"

HOOK = r"""
window.__errs = []; window.__sent = [];
addEventListener('error', e => __errs.push(String(e.message || (e.target && (e.target.src || e.target.href)) || e.type)), true);
addEventListener('unhandledrejection', e => __errs.push('rejection: ' + e.reason));
(() => { const was = console.error; console.error = (...a) => { __errs.push('console.error: ' + a.join(' ')); was.apply(console, a); }; })();
addEventListener('submit', e => { e.preventDefault(); __sent.push([...new FormData(e.target)]); });

window.q = s => document.querySelector(s);
window.qa = s => [...document.querySelectorAll(s)];
window.put = (s, v) => { const e = q(s); e.value = v; e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); };
window.press = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) throw new Error('no element ' + s); e.click(); };
window.b64 = o => { let bin = ''; new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)).forEach(c => bin += String.fromCharCode(c)); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
window.fontButton = name => qa('.lc-font').find(b => b.querySelector('.lc-font-name').textContent.replace(/ \d.*$/, '') === name);
window.textBox = () => q('#lcTextMultiRow').hidden ? q('#lcTextSingle') : q('#lcTextMulti');
window.snap = () => ({
  price: q('#lcPriceBig').textContent, line: q('#lcPriceLine').hidden ? '' : q('#lcPriceLine').textContent,
  width: q('#lcWidth').value, height: q('#lcHeight').value, capitals: q('#lcCap').textContent, area: q('#lcStatArea').textContent,
  type: q('[data-type][aria-pressed=true]').dataset.type, material: q('[data-material][aria-pressed=true]').dataset.material,
  font: q('.lc-font[aria-pressed=true] .lc-font-name').textContent, text: textBox().value, sets: q('#lcQty').textContent,
  spacing: q('#lcSpacing').textContent, pieces: q('#lcPieces').textContent, hull: q('#lcStage').style.background,
  fulfill: q('[data-fulfill][aria-pressed=true]').dataset.fulfill, button: q('#lcCta').textContent, disabled: q('#lcCta').disabled,
  missing: q('#lcMissing').hidden ? '' : q('#lcMissing').textContent, why: q('#lcCtaWhy').hidden ? '' : q('#lcCtaWhy').textContent
});

// Sets one design of the expected table through the page's own controls. A link sets the capital height, which has no box.
window.runCase = async function (c) {
  const i = c.input;
  location.hash = '#d=' + b64({v: 1, cap: i.capitalsTyped || 6});
  await new Promise(r => setTimeout(r, 30));
  press('[data-type="' + i.piece + '"]');
  put(q('#lcTextMultiRow').hidden ? '#lcTextSingle' : '#lcTextMulti', i.text);
  press(fontButton(i.font));
  press('[data-material="' + (i.vinyl.startsWith('Cast') ? 'cast' : i.vinyl.startsWith('Standard') ? 'cal' : 'print') + '"]');
  if (q('#lcConfirm').style.display !== 'none') press('#lcConfirmOk');
  while (q('.lc-remove')) press('.lc-remove');
  i.outlines.forEach((o, n) => {
    press('#lcAddOutline');
    press(qa('#lcOutlines .lc-box')[n].querySelector('[data-size="' + o.size + '"]'));
    if (o.metallic) { press(qa('#lcTargets .lc-target')[n + 1]); press('#lcMetal .lc-swatch'); }
  });
  if (i.shadow) {
    press('[data-shadow="on"]');
    press('[data-shstyle="' + i.shadow.style + '"]');
    press('[data-shdist="' + i.shadow.distance + '"]');
    press('[data-shdir="br"]');
  }
  for (let n = 0; n < Math.round(i.letterSpacing / 2); n++) press('#lcSpUp');
  if (i.documented) press('#lcDocumented');
  for (let n = 1; n < i.sets; n++) press('#lcQUp');
  press('[data-fulfill="' + (i.delivery.startsWith('Ship') ? 'ship' : 'install') + '"]');
  if (i.widthTyped) put('#lcWidth', String(i.widthTyped));
  if (i.heightTyped) put('#lcHeight', String(i.heightTyped));
  put('#lcZip', i.zip || '');
  return {widthIn: +q('#lcWidth').value, heightIn: +q('#lcHeight').value, capitalsIn: +q('#lcCap').textContent,
          areaSqFt: parseFloat(q('#lcStatArea').textContent), detail: q('#lcStatDetail').textContent,
          price: q('#lcPriceBig').textContent, priceLine: q('#lcPriceLine').hidden ? '' : q('#lcPriceLine').textContent,
          zipNote: q('#lcZipNote') && !q('#lcZipNote').hidden ? q('#lcZipNote').textContent : '', button: q('#lcCta').textContent};
};
"""

CONTRAST = r"""(() => {
  const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const behind = e => { const stack = []; for (let p = e; p; p = p.parentElement) { const c = parse(getComputedStyle(p).backgroundColor); if (c && c[3] > 0) { stack.push(c); if (c[3] === 1) break; } }
    return stack.reduceRight((under, top) => over(top, under), [255, 255, 255, 1]); };
  const light = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const roots = ['.lc-hero', 'main', '#florida-life', '#rules', '#lcConfirm', '#lcSend'].map(s => document.querySelector(s));
  const low = []; let checked = 0;
  for (const root of roots) for (const e of [root, ...root.querySelectorAll('*')]) {
    const field = e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && /^(text|email|tel)$/.test(e.type));
    if (!(field || [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))) continue;
    if (!e.getClientRects().length || e.closest('[hidden],svg,:disabled') || getComputedStyle(e).visibility === 'hidden') continue;
    const text = (field ? e.value || e.placeholder : e.textContent).trim();
    if (!text) continue;
    const color = field && !e.value ? getComputedStyle(e, '::placeholder').color : getComputedStyle(e).color;
    const under = behind(e), a = light(over(parse(color), under)), b = light(under), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    checked++;
    if (ratio < 4.5) low.push(ratio.toFixed(2) + ' ' + e.tagName + '.' + e.className + ' ' + text.slice(0, 30));
  }
  return {checked, low: [...new Set(low)]};
})()"""

# What may hold the focus on the page's own parts.
CONTROLS = ".lc-hero a, .lc-main button, .lc-main input, .lc-main textarea, .lc-main a, .lc-table-wrap"

results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + label + ("" if ok or detail == "" else " -- " + str(detail)), flush=True)


class Page:
    def __init__(self, base):
        self.base = base
        self.br = sip.Browser(1280, 900)
        self.br.ws.call("Network.enable")
        self.blocked()
        self.br.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": HOOK})

    def blocked(self, more=()):
        self.br.ws.call("Network.setBlockedURLs", {"urls": BLOCK + list(more)})

    def size(self, width, height, phone=False):
        self.br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": phone})

    def ev(self, js, wait=False):
        return self.br.ev(js, wait)

    def _until(self, js, what, seconds=30):
        end = time.time() + seconds
        while time.time() < end:
            try:
                if self.br.ev(js):
                    return
            except RuntimeError:     # the old document is being replaced
                pass
            time.sleep(0.1)
        raise RuntimeError("the page did not %s" % what)

    def leave(self):
        self.br.ws.call("Page.navigate", {"url": "about:blank"})
        self._until("location.href === 'about:blank'", "close")

    def open(self, fragment="", keep=False, fonts=16, page="lettering.html"):
        """Loads the page afresh. keep=True leaves the saved design in place."""
        self.leave()                  # the page saves its design as it is left, so the store is cleared after that
        if not keep:
            self.br.ws.call("Storage.clearDataForOrigin", {"origin": self.base, "storageTypes": "local_storage"})
        self.br.ws.call("Page.navigate", {"url": "%s/%s%s" % (self.base, page, fragment)})
        self._until("document.readyState === 'complete' && !!window.lcForm && "
                    "[...document.fonts].filter(f => f.family.includes('LC ') && f.status === 'loaded').length === %d" % fonts, "become ready")
        time.sleep(0.25)

    def key(self, key, code, number, shift=False):
        for kind in ("keyDown", "keyUp"):
            self.br.ws.call("Input.dispatchKeyEvent", dict({"type": kind, "key": key, "code": code, "windowsVirtualKeyCode": number, "modifiers": 8 if shift else 0},
                                                           **({"text": "\r"} if key == "Enter" and kind == "keyDown" else {})))
        time.sleep(0.1)

    def errors(self):
        """The page's own errors: a load this check blocks is not one."""
        blocked = [p.strip("*") for p in BLOCK]
        return [e for e in self.ev("window.__errs") if not (e.startswith("http") and any(b in e for b in blocked))]

    def sent(self):
        return self.ev("window.__sent.length ? __sent[__sent.length - 1] : null")


def money(text):
    return [int(n.replace(",", "")) for n in re.findall(r"\$([\d,]+)", text)]


def judge(got, want):
    """(problems, size differences in percent, the price step or None) for one design."""
    problems, step, sizes = [], None, []
    for key in ("widthIn", "heightIn", "capitalsIn"):
        sizes.append(abs(got[key] - want[key]) / want[key] * 100)
        if sizes[-1] > 0.5:
            problems.append("%s %s, expected %s" % (key, got[key], want[key]))
    if abs(got["areaSqFt"] - want["areaSqFt"]) > max(0.011, want["areaSqFt"] * 0.011):
        problems.append("area %s, expected %s" % (got["areaSqFt"], want["areaSqFt"]))
    if got["detail"] != want["detail"]:
        problems.append("detail %s, expected %s" % (got["detail"], want["detail"]))
    if got["price"] != want["price"]:
        a, b = money(got["price"]), money(want["price"])
        if not problems and a and len(a) == len(b) and all(abs(x - y) in (0, 5) for x, y in zip(a, b)):
            step = "%s, expected %s" % (got["price"], want["price"])
        else:
            problems.append("price %s, expected %s" % (got["price"], want["price"]))
    if not step and got["priceLine"] != want["priceLine"]:
        problems.append("price line %r, expected %r" % (got["priceLine"], want["priceLine"]))
    for key in ("zipNote", "button"):
        if got[key] != want[key]:
            problems.append("%s %r, expected %r" % (key, got[key], want[key]))
    return problems, sizes, step


def table(page, label):
    page.open()
    bad, worst, steps = [], 0, []
    for case in EXPECTED:
        problems, sizes, step = judge(page.ev("runCase(%s)" % json.dumps(case), True), case["shows"])
        worst = max([worst] + sizes)
        if problems:
            bad.append("%s: %s" % (case["case"], "; ".join(problems)))
        if step:
            steps.append("%s: %s" % (case["case"], step))
    check("%s: all %d designs show the expected sizes, detail level, price, ZIP note and button" % (label, len(EXPECTED)), len(EXPECTED) == 72 and not bad, bad[:8])
    print("      largest size difference %.3f percent; prices that took the $5 step: %s" % (worst, steps or "none"))
    check("%s: no page errors" % label, not page.errors(), page.errors())


def sec_sizes(page):
    table(page, "sizes")


def sec_spacing(page):
    took = page.br.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": "delete CanvasRenderingContext2D.prototype.letterSpacing;"})
    try:
        page.open()
        check("spacing: the canvas has no letterSpacing setting here", page.ev("!('letterSpacing' in document.createElement('canvas').getContext('2d'))"))
        table(page, "spacing")
    finally:
        page.br.ws.call("Page.removeScriptToEvaluateOnNewDocument", {"identifier": took["identifier"]})


NUMBER = re.compile(r"\d+(?:\.\d+)?")


def near(want, got):
    """The same words, with each number within 0.5 percent."""
    if NUMBER.sub("#", want) != NUMBER.sub("#", got):
        return False
    return all(abs(float(a) - float(b)) <= max(float(a) * 0.005, 0.0051) for a, b in zip(NUMBER.findall(want), NUMBER.findall(got)))


def same_fields(want, got):
    """Names in order and values equal; measured sizes may differ by 0.5 percent. Returns what differs."""
    names = [k for k, _ in got or []]
    if names != [k for k, _ in want] + ["designLink"]:
        return "fields sent: %s" % names
    bad = []
    for (name, value), (_, sent) in zip(want, got):
        if name == "size":
            ok = near(value, sent)
        elif name == "colors":
            width = re.compile(r"[\d.]+ in wide")
            ok = width.sub("# in wide", value) == width.sub("# in wide", sent) and all(near(a, b) for a, b in zip(width.findall(value), width.findall(sent)))
        else:
            ok = value == sent
        if not ok:
            bad.append("%s %r, expected %r" % (name, sent, value))
    return "; ".join(bad)


def decode(link):
    """The design a link holds; nothing when it holds none."""
    part = link.partition("#d=")[2]
    if not part:
        return {}
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)).decode("utf-8"))


def lead(request):
    return [("services", "Custom Vinyl Lettering"), ("source", "lettering-creator"), ("request", request),
            ("name", "Pat Sample"), ("email", "pat@example.test")]


def body(piece, text, size, colors, delivery, price, documented="No", inside="No"):
    return [("piece", piece), ("text", text), ("font", "Anton"), ("size", size), ("vinyl", "Cast vinyl"), ("colors", colors),
            ("sets", "1"), ("letterSpacing", "+0"), ("alignment", "Center"), ("documented", documented), ("insideWindow", inside),
            ("delivery", delivery), ("price", price)]


GOLD = "Letters: Navy (220-27)\nOutline 1: Imitation Gold (225 film), medium, %s in wide"
CONTACT = ("Pat Sample", "pat@example.test", "321-555-0100", "32780", "Please call in the morning.")


def sec_sent(page):
    def send(name="Pat Sample", email="pat@example.test", phone="", zip_="", message=""):
        page.ev("if (q('#lcSend').style.display === 'none') press('#lcCta'); 1")
        for field, value in (("#lcSendName", name), ("#lcSendEmail", email), ("#lcSendPhone", phone), ("#lcSendZip", zip_), ("#lcSendMessage", message)):
            page.ev("put(%s, %s); 1" % (json.dumps(field), json.dumps(value)))
        before = page.ev("__sent.length")
        page.ev("press('#lcForm button[type=submit]'); 1")
        return page.sent() if page.ev("__sent.length") > before else None

    page.open()
    check("sent: the form posts to the contact form's address",
          page.ev("q('#lcForm').action === 'https://formspree.io/f/xdkeobbl' && q('#lcForm').method === 'post'"))
    page.ev("put('#lcWidth', '30'); 1")
    blocked = [label for label, args in (("no name", dict(name="", phone="1", zip_="32780")), ("a blank name", dict(name="   ", phone="1", zip_="32780")),
                                         ("no email", dict(email="", phone="1", zip_="32780")), ("a bad email", dict(email="pat", phone="1", zip_="32780")),
                                         ("an install with no phone", dict(zip_="32780")), ("an install with no ZIP", dict(phone="1")),
                                         ("a two-digit ZIP", dict(phone="1", zip_="32"))) if send(**args) is not None]
    check("sent: name and email are required, and for an install the phone and a 5-digit ZIP", not blocked, "sent with " + ", ".join(blocked))

    got = send(phone="321-555-0100", zip_="32780", message="Please call in the morning.")
    want = lead("Install booking") + [("phone", "321-555-0100"), ("zip", "32780")] + body(
        "Boat name", "Second Wind", "30 in wide × 6.07 in tall, capital letters 4.97 in", GOLD % "0.35", "We install it", "$470") + [
        ("driving", "about $25 per visit"), ("message", "Please call in the morning.")]
    check("sent: an install sends exactly these fields", not same_fields(want, got), same_fields(want, got))
    link = dict(got or []).get("designLink", "")
    held = decode(link)
    check("sent: the design link is on this host and holds the design only",
          link.startswith(page.base + "/lettering.html#d=") and sorted(held) == sorted("v t d f sp al m c c2 fm o sh hu cap sx lk q fu in x".split())
          and not any(c in json.dumps(held) for c in CONTACT), [link[:60], sorted(held)])
    check("sent: the ZIP typed in the window fills the ZIP of step 6", page.ev("q('#lcZip').value") == "32780")

    page.open()
    page.ev("press('[data-fulfill=ship]'); put('#lcWidth', '24'); 1")
    got = send()
    want = lead("Order request") + body("Boat name", "Second Wind", "24 in wide × 4.86 in tall, capital letters 3.98 in", GOLD % "0.28",
                                        "Ship it to me", "$125") + [("shipping", "$15")]
    check("sent: a shipped order sends exactly these fields and leaves out the blank phone, ZIP and message", not same_fields(want, got), same_fields(want, got))

    page.open()
    page.ev("press('[data-fulfill=ship]'); press('.lc-remove'); put('#lcHeight', '27'); 1")
    got = send()
    want = lead("Shipping quote") + body("Boat name", "Second Wind", "147.12 in wide × 27 in tall, capital letters 24.97 in", "Letters: Navy (220-27)",
                                         "Ship it to me", "$805") + [("shipping", "Quoted for lettering over 24 in tall")]
    check("sent: a shipping quote sends exactly these fields", not same_fields(want, got), same_fields(want, got))

    page.open()
    page.ev("press('[data-type=other]'); press('[data-fulfill=ship]'); press('.lc-remove'); press('#lcInside'); 1")
    got = send()
    want = lead("Custom quote") + body("Other lettering", "Open daily\n9 am to 5 pm", "36.05 in wide × 16.3 in tall, capital letters 6 in",
                                       "Letters: Navy (220-27)", "Ship it to me", "Custom quote", inside="Yes")
    check("sent: other lettering sends exactly these fields and keeps its line breaks", not same_fields(want, got), same_fields(want, got))

    page.ev("press('#lcSendClose'); 1")
    check("sent: closing the window keeps the design", page.ev("snap().type === 'other' && q('#lcSend').style.display === 'none'"))
    check("sent: no page errors", not page.errors(), page.errors())


DESIGNS = {
    "name": {"v": 1, "t": "name", "d": 1, "f": "lobster", "sp": 0.04, "al": "left", "m": "print", "c": "#FF3366", "c2": "#00AA88", "fm": "gradient",
             "o": [["thin", "#FFFFFF"], ["thick", "#123456"]], "sh": [1, "soft", "tl", "far", "light", "#222222"], "cap": 5, "sx": 1.2, "lk": 0, "q": 3,
             "fu": "ship", "x": "Sea\nBreeze"},
    "port": {"v": 1, "t": "port", "f": "cinzel", "sp": -0.02, "m": "cal", "c": "#FFFFFF", "o": [], "sh": [1, "hard", "bl", "near", "dark", "#141414"],
             "cap": 4, "q": 2, "fu": "install", "x": "Cape Canaveral, FL"},
    "reg": {"v": 1, "t": "reg", "f": "oswald", "o": [], "cap": 3.5, "q": 2, "fu": "ship", "x": "FL 9876 ZZ"},
    "other": {"v": 1, "t": "other", "f": "pacifico", "cap": 2, "in": 1, "fu": "install", "x": "No wake <zone> & \"quotes\" 'here'"},
}


def sec_links(page):
    for piece, design in DESIGNS.items():
        page.open()
        first = page.ev("location.hash = '#d=' + b64(%s); new Promise(r => setTimeout(() => r(snap()), 200))" % json.dumps(design), True)
        page.ev("press('#lcCta'); put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); put('#lcSendPhone', '321-555-0100'); "
                "put('#lcSendZip', '32780'); press('#lcForm button[type=submit]'); 1")
        link = dict(page.sent() or []).get("designLink", "")
        if "#d=" not in link:
            check("links: %s sends a design link" % piece, False, first)
            continue
        page.open(link[link.index("#"):])
        second = page.ev("snap()")
        differs = {k: (first[k], second[k]) for k in first if first[k] != second[k]}
        check("links: %s opens from its link with the same choices, size and price" % piece,
              not differs and first["type"] == piece and first["text"] == design["x"] and page.ev("location.hash") == "", differs or first)
        check("links: %s link holds no contact details" % piece, not any(c in json.dumps(decode(link)) for c in CONTACT), decode(link))
    check("links: no page errors", not page.errors(), page.errors())


def encode(value):
    text = value if isinstance(value, str) else json.dumps(value)
    return "#d=" + base64.urlsafe_b64encode(text.encode("utf-8")).decode().rstrip("=")


MARKUP = "<img src=x onerror=window.__ran=1>"
UNREADABLE = [("an empty link", "#d="), ("broken escapes", "#d=%%%%"), ("not base64", "#d=not-base64!!!"), ("not JSON", encode("not json")),
              ("a list", encode([1, 2])), ("null", encode(None)), ("another version", encode({"v": 2, "t": "reg"})),
              ("cut-off JSON", encode("{" * 3000)), ("too long", "#d=" + "A" * 20000)]
EDITED = [
    ("unknown values", {"v": 1, "t": "__proto__", "f": "constructor", "m": "toString", "al": MARKUP, "c": "url(javascript:alert(1))", "c2": "red",
                        "o": [["__proto__", "<script>"], ["huge", 7]], "sh": [1, "__proto__", "constructor", "x", "y", "expression(1)"],
                        "hu": "#000000;}body{display:none", "cap": -5, "sx": 99, "lk": 0, "q": 1e9, "fu": "constructor", "sp": 50, "x": MARKUP}),
    ("wrong kinds", '{"v":1,"cap":1e999,"q":2.5,"sp":"0.1","o":{"length":99999999},"x":{"toString":1},"texts":{"__proto__":{"a":1},"name":5}}'),
    ("a script font on a registration number", {"v": 1, "t": "reg", "f": "great-vibes", "x": "<b>FL</b> 1\n2\n3", "cap": 0.0001}),
]
OFFERED = r"""(() => {
  const s = snap(), out = [];
  if (!['name', 'port', 'reg', 'other'].includes(s.type)) out.push('type ' + s.type);
  if (!['cast', 'cal', 'print'].includes(s.material)) out.push('material ' + s.material);
  if (!fontButton(s.font.replace(/ \d.*$/, '')) || fontButton(s.font.replace(/ \d.*$/, '')).disabled) out.push('font ' + s.font);
  if (!(+s.sets >= 1 && +s.sets <= 20 && +s.sets % 1 === 0)) out.push('sets ' + s.sets);
  if (!(+s.width > 0 && +s.width < 2000 && +s.height > 0 && +s.height <= 58)) out.push('size ' + s.width + ' x ' + s.height);
  if (/NaN|undefined|null|Infinity|\[object/.test(q('main').textContent)) out.push('a broken value in the page text');
  if (window.__ran || qa('img[src=x], main script, main b').length) out.push('markup from the link became elements');
  return out;
})()"""


# Design links made by the page before the driving, film and layout changes, and what each must open as.
OLD_LINKS = {
    'name': ('eyJ2IjoxLCJ0IjoibmFtZSIsImQiOjEsImYiOiJsb2JzdGVyIiwic3AiOjAuMDQsImFsIjoibGVmdCIsIm0iOiJwcmludCIsImMiOiIjRkYzMzY2IiwiYzIiOiIjMDBBQTg4IiwiZm0iOiJncmFkaWVudCIsIm8iOltbInRoaW4iLCIjRkZGRkZGIl0sWyJ0aGljayIsIiMxMjM0NTYiXV0sInNoIjpbMSwic29mdCIsInRsIiwiZmFyIiwibGlnaHQiLCIjMjIyMjIyIl0sImh1IjoiI0YzRjRGMSIsImNhcCI6NSwic3giOjEuMiwibGsiOjAsInEiOjMsImZ1Ijoic2hpcCIsImluIjowLCJ4IjoiU2VhXG5CcmVlemUifQ',
        {'type': 'name', 'material': 'print', 'font': 'Lobster', 'text': 'Sea\nBreeze', 'width': '25.87', 'height': '14.79', 'sets': '3', 'spacing': '+4', 'hull': 'rgb(243, 244, 241)', 'fulfill': 'ship'}),
    'port': ('eyJ2IjoxLCJ0IjoicG9ydCIsImQiOjAsImYiOiJjaW56ZWwiLCJzcCI6LTAuMDIsImFsIjoiY2VudGVyIiwibSI6ImNhbCIsImMiOiIjRkZGRkZGIiwiYzIiOiIjMDA3MUJDIiwiZm0iOiJzb2xpZCIsIm8iOltdLCJzaCI6WzEsImhhcmQiLCJibCIsIm5lYXIiLCJkYXJrIiwiIzExMTExMSJdLCJodSI6IiNGM0Y0RjEiLCJjYXAiOjQsInN4IjoxLCJsayI6MSwicSI6MiwiZnUiOiJpbnN0YWxsIiwiaW4iOjAsIngiOiJDYXBlIENhbmF2ZXJhbCwgRkwifQ',
        {'type': 'port', 'material': 'cal', 'font': 'Cinzel', 'text': 'Cape Canaveral, FL', 'width': '58', 'height': '5.1', 'sets': '2', 'spacing': '-2', 'hull': 'rgb(243, 244, 241)', 'fulfill': 'install'}),
    'reg': ('eyJ2IjoxLCJ0IjoicmVnIiwiZCI6MCwiZiI6Im9zd2FsZCIsInNwIjowLCJhbCI6ImNlbnRlciIsIm0iOiJjYXN0IiwiYyI6IiMxQjJBNEEiLCJjMiI6IiMwMDcyQ0UiLCJmbSI6InNvbGlkIiwibyI6W10sInNoIjpbMCwiaGFyZCIsImJyIiwibWlkIiwibWVkaXVtIiwiIzE0MTQxNCJdLCJodSI6IiNGM0Y0RjEiLCJjYXAiOjMuNSwic3giOjEsImxrIjoxLCJxIjoyLCJmdSI6InNoaXAiLCJpbiI6MCwieCI6IkZMIDk4NzYgWloifQ',
        {'type': 'reg', 'material': 'cast', 'font': 'Oswald', 'text': 'FL 9876 ZZ', 'width': '18.12', 'height': '3.6', 'sets': '2', 'spacing': '+0', 'hull': 'rgb(243, 244, 241)', 'fulfill': 'ship'}),
    'other': ('eyJ2IjoxLCJ0Ijoib3RoZXIiLCJkIjowLCJmIjoicGFjaWZpY28iLCJzcCI6MCwiYWwiOiJjZW50ZXIiLCJtIjoiY2FzdCIsImMiOiIjMUIyQTRBIiwiYzIiOiIjMDA3MkNFIiwiZm0iOiJzb2xpZCIsIm8iOltbIm1lZGl1bSIsIiNDOUEyMjciXV0sInNoIjpbMCwiaGFyZCIsImJyIiwibWlkIiwibWVkaXVtIiwiIzE0MTQxNCJdLCJodSI6IiNGM0Y0RjEiLCJjYXAiOjIsInN4IjoxLCJsayI6MSwicSI6MSwiZnUiOiJpbnN0YWxsIiwiaW4iOjEsIngiOiJObyB3YWtlIDx6b25lPiAmIFwicXVvdGVzXCIgJ2hlcmUnIn0',
        {'type': 'other', 'material': 'cast', 'font': 'Pacifico', 'text': 'No wake <zone> & "quotes" \'here\'', 'width': '34.01', 'height': '3.35', 'sets': '1', 'spacing': '+0', 'hull': 'rgb(243, 244, 241)', 'fulfill': 'install'}),
    'multicolor': ('eyJ2IjoxLCJ0IjoibmFtZSIsImQiOjAsImYiOiJhbnRvbiIsInNwIjowLCJhbCI6ImNlbnRlciIsIm0iOiJjYXN0IiwiYyI6IiMxRDRBQTgiLCJjMiI6IiMwMDcyQ0UiLCJmbSI6InNvbGlkIiwibyI6W1sibWVkaXVtIiwiI0M5QTIyNyJdXSwic2giOlswLCJoYXJkIiwiYnIiLCJtaWQiLCJtZWRpdW0iLCIjMTQxNDE0Il0sImh1IjoiI0YzRjRGMSIsImNhcCI6Niwic3giOjEsImxrIjoxLCJxIjoxLCJmdSI6InNoaXAiLCJpbiI6MCwieCI6IkJsdWUgTm90ZSJ9',
        {'type': 'name', 'material': 'cast', 'font': 'Anton', 'text': 'Blue Note', 'width': '26.44', 'height': '6.89', 'sets': '1', 'spacing': '+0', 'hull': 'rgb(243, 244, 241)', 'fulfill': 'ship'})
}


def sec_old(page):
    for name, (link, want) in OLD_LINKS.items():
        page.open("#d=" + link)
        now = page.ev("snap()")
        differs = {k: (now[k], v) for k, v in want.items() if now[k] != v}
        check("old: the earlier %s link opens the same design" % name, not differs, differs)
    check("old: no page errors", not page.errors(), page.errors())


FIELD = """(() => { press('#lcCta'); put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); put('#lcSendPhone', '321-555-0100');
  if (%s !== null) put('#lcSendZip', %s); const before = __sent.length; press('#lcForm button[type=submit]');
  const got = __sent.length > before ? __sent[__sent.length - 1] : null; press('#lcSendClose');
  return got && {names: got.map(f => f[0]), driving: Object.fromEntries(got).driving || ''}; })()"""
NOTE = "q('#lcZipNote') && !q('#lcZipNote').hidden ? q('#lcZipNote').textContent : ''"
LINE = "q('#lcPriceLine').hidden ? '' : q('#lcPriceLine').textContent"
INSIDE = "Driving to this ZIP code: about $25 per visit, round trip."
OUTSIDE = "This is outside our usual area, so we will quote the travel. We can also ship it to you."


def sec_driving(page):
    page.open()
    page.ev("put('#lcWidth', '30'); 1")
    for label, zip_, note, line in (("a ZIP code in the install area", "32780", INSIDE, "+ driving, about $25 per visit."),
                                    ("a ZIP code outside it", "32720", OUTSIDE, ""), ("four digits", "3278", "", "")):
        page.ev("put('#lcZip', '%s'); 1" % zip_)
        got = [page.ev(NOTE), page.ev(LINE)]
        check("driving: %s shows its note and price line" % label, got == [note, line], got)
    page.ev("put('#lcZip', '32780'); 1")
    sent = page.ev(FIELD % ("null", "null"))
    check("driving: an install in the area sends the drive per visit, after shipping's place and before the message",
          sent and sent["driving"] == "about $25 per visit" and sent["names"].index("driving") == sent["names"].index("price") + 1, sent)
    sent = page.ev(FIELD % ('"32720"', '"32720"'))
    check("driving: an install outside the area sends that the travel is to be quoted",
          sent and sent["driving"] == "Outside our usual area, to be quoted", sent)
    check("driving: the ZIP typed in the window shows its note on the page", page.ev(NOTE) == OUTSIDE, page.ev(NOTE))
    page.ev("put('#lcZip', '32129'); press('[data-fulfill=ship]'); 1")
    sent = page.ev(FIELD % ("null", "null"))
    check("driving: a shipped order shows no drive and sends no driving field",
          page.ev(NOTE) == "" and "driving" not in page.ev(LINE) and sent and "driving" not in sent["names"], sent)
    check("driving: no page errors", not page.errors(), page.errors())


FILMS = [
    ("a one-color cast design", {"v": 1, "m": "cast", "c": "#1B2A4A", "o": []}, "Letters: Navy (220-27)"),
    ("a multi-color cast design", {"v": 1, "m": "cast", "c": "#1B2A4A", "o": [["medium", "#C9A227"], ["thin", "#FFFFFF"]]},
     "Letters: Navy (220-27) | Outline 1: Imitation Gold (225 film) | Outline 2: White (225 film)"),
    ("a multi-color cast design with a metallic", {"v": 1, "m": "cast", "c": "#FFFFFF", "o": [["medium", "#C9A43A"]]},
     "Letters: White (225 film) | Outline 1: Gold metallic (225 film)"),
    ("standard vinyl", {"v": 1, "m": "cal", "c": "#FFFFFF", "o": []}, "Letters: White (ORACAL 651)"),
    ("printed vinyl", {"v": 1, "m": "print", "c": "#E91E8C", "o": []}, "Letters: Hot Pink (#E91E8C)"),
]


def sec_films(page):
    for label, design, want in FILMS:
        page.open(encode(design))
        page.ev("put('#lcWidth', '30'); press('#lcCta'); put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); "
                "put('#lcSendPhone', '321-555-0100'); put('#lcSendZip', '32780'); press('#lcForm button[type=submit]'); 1")
        colors = dict(page.sent() or []).get("colors", "")
        got = " | ".join(re.sub(r", (thin|medium|thick), [\d.]+ in wide", "", line) for line in colors.split("\n"))
        check("films: %s reads %s" % (label, want), got == want, got)
    check("films: no page errors", not page.errors(), page.errors())


ORDER = """(() => ({panel: [q('#lcCta').disabled, q('#lcCtaWhy').hidden ? '' : q('#lcCtaWhy').textContent],
  bar: q('#lcMiniCta') ? [q('#lcMiniCta').disabled, q('#lcMiniWhy').hidden ? '' : q('#lcMiniWhy').textContent] : null}))()"""
NOT_OFFERED = "Royal Blue on the letters is not available when a design has more than one color. Pick another color, or switch to printed."


def sec_blocked(page):
    page.open()
    page.ev("press('.lc-remove'); 1")
    page.ev("press(qa('#lcPalette .lc-swatch').find(b => /Royal Blue/.test(b.getAttribute('aria-label') || b.title))); 1")
    free = page.ev(ORDER)
    page.ev("press('#lcAddOutline'); 1")
    held = page.ev(ORDER)
    check("blocked: a second color turns both order buttons off, and each says why",
          free == {"panel": [False, ""], "bar": [False, ""]} and held == {"panel": [True, NOT_OFFERED], "bar": [True, NOT_OFFERED]}, [free, held])
    page.ev("press('#lcCta'); 1")
    check("blocked: the send window does not open", page.ev("q('#lcSend').style.display") == "none")
    page.ev("press('#lcFix'); 1")
    fixed = page.ev(ORDER)
    check("blocked: Use the closest colors turns the order buttons on", fixed == {"panel": [False, ""], "bar": [False, ""]}, fixed)
    page.open(encode({"v": 1, "m": "cast", "c": "#1D4AA8", "o": [["medium", "#C9A227"]]}))
    held = page.ev(ORDER)
    check("blocked: a design link with such a color opens with the order buttons off", held == {"panel": [True, NOT_OFFERED], "bar": [True, NOT_OFFERED]}, held)
    check("blocked: no page errors", not page.errors(), page.errors())


def sec_hostile(page):
    page.open()
    default = page.ev("snap()")
    check("hostile: the page starts on the default design", default["type"] == "name" and default["text"] == "Second Wind" and default["font"] == "Anton", default)
    wrong = []
    for label, fragment in UNREADABLE:
        page.open(fragment)
        now = page.ev("snap()")
        if now != default or page.errors():
            wrong.append([label, {k: now[k] for k in now if now[k] != default[k]}, page.errors()])
    check("hostile: a link that cannot be read shows the default design", not wrong, wrong)
    wrong = []
    for label, design in EDITED:
        page.open(encode(design))
        found = page.ev(OFFERED) + page.errors()
        if found:
            wrong.append([label, found])
    check("hostile: an edited link shows only values the page offers, and its text only as text", not wrong, wrong)
    page.open(encode({"v": 1, "x": MARKUP}))
    check("hostile: customer text with markup in it is shown as typed", page.ev("textBox().value") == MARKUP[:28], page.ev("textBox().value"))

    page.open()
    page.ev("press('[data-type=port]'); put('#lcTextSingle', 'Saved Port, FL'); put('#lcZip', '32796'); 1")
    time.sleep(0.5)
    saved = page.ev("snap()")
    page.open(keep=True)
    again = page.ev("snap()")
    saved["line"] = ""                # the ZIP is not kept, so neither is the drive in the price line
    check("hostile: reloading shows the saved design", again == saved, {k: (saved[k], again[k]) for k in saved if saved[k] != again[k]})
    check("hostile: the ZIP is not kept", page.ev("q('#lcZip').value") == "")
    page.open("#d=garbage", keep=True)
    broken = page.ev("snap()")
    page.open(keep=True)
    check("hostile: a damaged link shows the default and leaves the saved design as it was",
          broken == default and page.ev("snap().text") == "Saved Port, FL", [broken["text"], page.ev("snap().text")])

    page.open()
    page.ev("press('#lcCta'); put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); put('#lcSendPhone', '321-555-0100'); "
            "put('#lcSendZip', '32780'); put('#lcSendMessage', 'Please call in the morning.'); press('#lcForm button[type=submit]'); 1")
    stored = page.ev("JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie])")
    check("hostile: after sending, no contact detail is stored anywhere in the browser",
          page.sent() is not None and not any(c in stored for c in CONTACT), stored[:300])


def sec_fonts(page):
    page.open()
    wrong = []
    page.ev("press('[data-type=other]'); 1")
    for font, missing in NOT_IN.items():
        names = ["“%s”" % c for c in missing[:3]] + (["%d more" % (len(missing) - 3)] if len(missing) > 3 else [])
        want = "%s has no %s or %s. Use another character or pick another font." % (font, ", ".join(names[:-1]), names[-1])
        page.ev("press(fontButton(%s)); put('#lcTextMulti', %s); 1" % (json.dumps(font), json.dumps("A" + PROBE)))
        bad = page.ev("snap()")
        page.ev("put('#lcTextMulti', %s); 1" % json.dumps("A" + "".join(c for c in PROBE if c not in missing)))
        good = page.ev("snap()")
        if not (bad["missing"] == want and bad["disabled"] and bad["price"] == "—" and bad["width"] == "" and good["missing"] == "" and not good["disabled"]):
            wrong.append([font, bad["missing"], bad["disabled"], good["missing"]])
    check("fonts: each of the %d fonts names a character it does not have, shows no size or price and cannot be sent" % len(NOT_IN),
          len(NOT_IN) == 16 and not wrong, wrong[:3])

    page.open()
    wrong = []
    for piece in ("name", "port", "reg", "other"):
        page.ev("press('[data-type=%s]'); put(q('#lcTextMultiRow').hidden ? '#lcTextSingle' : '#lcTextMulti', '   '); press('#lcCta'); 1" % piece)
        now = page.ev("snap()")
        if not (now["disabled"] and now["why"] and page.ev("q('#lcSend').style.display") == "none"):
            wrong.append([piece, now["disabled"], now["why"]])
    check("fonts: an empty text cannot be sent, for each of the four pieces", not wrong, wrong)

    page.blocked(["*anton-400.woff2*"])
    try:
        page.open(fonts=15)
        time.sleep(0.5)
        now = page.ev("snap()")
        check("fonts: a font file that does not load gives no size and no price, and the design cannot be sent",
              now["price"] == "—" and now["width"] == "" and now["height"] == "" and now["disabled"] and "did not load" in now["why"], now)
        asked = page.ev("performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('lettering-fonts'))")
        check("fonts: the lettering fonts are asked for from /vendor/lettering-fonts/ on this site",
              len(asked) == 16 and all(n.startswith(page.base + "/vendor/lettering-fonts/") for n in asked), asked[:3])
    finally:
        page.blocked()


def sec_question(page):
    page.open()
    dialog = "(() => q('#lcConfirm').style.display === 'none' ? null : [q('#lcConfirmTitle').textContent, q('#lcConfirmBody').textContent, q('#lcConfirmWarn').textContent, q('#lcConfirmOk').textContent])()"
    to_print = ["Switch to printed cast vinyl?", "Printed lettering is one piece in full color, so it can have gradients and smooth shadows. Your colors and outlines move to printed vinyl.",
                "Metallics are cut vinyl only, not printed.", "Switch to printed"]
    to_cut = ["Switch to cut vinyl?", "Cut vinyl is solid film. Each color becomes its own cut layer, installed separately, and the price is per layer.",
              "Gradients and smooth shadows are removed. Colors change to the closest film color.", "Switch to cut vinyl"]
    page.ev("press('[data-material=print]'); 1")
    check("question: cut to printed asks first", page.ev(dialog) == to_print, page.ev(dialog))
    page.ev("press('#lcConfirmCancel'); 1")
    check("question: Cancel keeps the cut vinyl", page.ev(dialog) is None and page.ev("snap().material") == "cast")
    page.ev("press('[data-material=print]'); press('#lcConfirmOk'); press('[data-fill=gradient]'); press('[data-shadow=on]'); press('[data-shstyle=soft]'); 1")
    check("question: printed offers a gradient and a smooth shadow", page.ev("snap().material") == "print" and page.ev("q('[data-fill=gradient]').getAttribute('aria-pressed')") == "true"
          and page.ev("q('[data-shstyle=soft]').getAttribute('aria-pressed')") == "true")
    page.ev("press('[data-material=cal]'); 1")
    check("question: printed to cut asks first", page.ev(dialog) == to_cut, page.ev(dialog))
    page.ev("press('#lcConfirmCancel'); 1")
    check("question: Cancel keeps the printed vinyl", page.ev("snap().material") == "print")
    page.ev("press('[data-material=cal]'); press('#lcConfirmOk'); 1")
    check("question: switching to cut removes the gradient and the smooth shadow",
          page.ev("snap().material") == "cal" and page.ev("q('[data-fill=solid]').getAttribute('aria-pressed')") == "true"
          and page.ev("q('[data-shstyle=hard]').getAttribute('aria-pressed')") == "true")
    page.ev("press('[data-material=cast]'); 1")
    check("question: between the two cut vinyls there is no question", page.ev(dialog) is None and page.ev("snap().material") == "cast")
    for label, control, first in (("a gradient", "[data-fill=gradient]", "Gradients need printed vinyl. "), ("a smooth shadow", "[data-shstyle=soft]", "Smooth shadows need printed vinyl. ")):
        page.ev("press(%s); 1" % json.dumps(control))
        asked = page.ev(dialog)
        check("question: %s on cut vinyl asks to switch to printed" % label, asked and asked[0] == to_print[0] and asked[1] == first + to_print[1], asked)
        page.ev("press('#lcConfirmCancel'); 1")
    check("question: no page errors", not page.errors(), page.errors())


# (width, height, a phone). A phone is emulated as one: its scrollbar takes no width.
SIZES = [(320, 568, True), (390, 664, True), (390, 844, True), (664, 390, True), (844, 390, True), (768, 1024, False), (820, 1180, False),
         (880, 800, False), (959, 888, False), (999, 800, False), (1000, 700, False), (1024, 768, False), (1280, 600, False),
         (1366, 768, False), (1440, 800, False), (1440, 900, False)]

# What is on screen: the previews, whether a preview and an order button are wholly in view, and what each floating button lies over.
SEEN = r"""(() => {
  const H = innerHeight, W = document.documentElement.clientWidth;
  const rect = s => { const e = q(s); if (!e || !e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') return null; const r = e.getBoundingClientRect(); return r.width && r.height ? r : null; };
  const whole = r => !!r && r.top >= -0.5 && r.bottom <= H + 0.5 && r.left >= -0.5 && r.right <= W + 0.5;
  // a part of a box that scrolls, or of a part under the bar, counts only where it shows
  const shown = s => { const r = rect(s); if (!r) return false; const e = q(s);
    return [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5]].every(([x, y]) => { const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return !!hit && (e.contains(hit) || !!hit.closest('#chemcalc-chatbot, .fab-donate')); }); };
  const texts = s => { const e = q(s); if (!e || !e.getClientRects().length) return []; const range = document.createRange(); range.selectNodeContents(e); return [...range.getClientRects()]; };
  const orders = ['#lcCta', '#lcMiniCta', '.lc-mini-btn'];
  const keep = {preview: ['#lcStage', '#lcMiniStage'].map(rect), order: orders.concat('#lcForm button[type=submit]').map(rect),
    price: ['#lcPriceBig', '#lcPriceLine', '#lcMiniPrice', '#lcMiniLine'].flatMap(texts)};
  const covered = [];
  for (const [name, s] of [['donate', '.fab-donate'], ['chat', '#chatbot-toggle']]) {
    const b = rect(s); if (!b) continue;
    for (const [what, list] of Object.entries(keep))
      if (list.some(r => r && r.width && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top && r.bottom > 0 && r.top < H)) covered.push(name + ' over ' + what);
  }
  const clear = s => { const e = q(s); const b = e.getBoundingClientRect(); return !Object.values(keep).flat().some(r => r && r.width && r.left < b.right + 8 && r.right > b.right - b.height - 8 && r.top < b.bottom + 8 && r.bottom > b.top - 8); };
  const bar = rect('.lc-mini');
  return {preview: whole(rect('#lcStage')) && shown('#lcStage') || whole(rect('#lcMiniStage')) && shown('#lcMiniStage'),
    order: orders.some(s => whole(rect(s)) && shown(s)),
    previews: ['#lcStage', '#lcMiniStage'].filter(s => { const r = rect(s); return r && r.bottom > 0 && r.top < H; }).length,
    wide: document.documentElement.scrollWidth - W, covered, bar: bar ? bar.height : 0, barTop: bar ? bar.top : null,
    idle: ['.fab-donate', '#chatbot-toggle'].filter(s => q(s) && getComputedStyle(q(s)).visibility === 'hidden' && clear(s))};
})()"""


def look(page, y):
    page.ev("window.scrollTo(0, %d); 1" % y)
    time.sleep(0.12)
    return page.ev(SEEN)


def stops(first, last, step=300):
    return list(range(first, max(first, last), step)) + [max(first, last)]


def sec_layout(page):
    try:
        for width, height, phone in SIZES:
            size = "layout %dx%d" % (width, height)
            page.size(width, height, phone)
            page.open()
            time.sleep(0.4)
            steps = page.ev("(() => { const r = q('.lc-col').getBoundingClientRect(); return [r.top + scrollY, r.bottom + scrollY]; })()")
            end = page.ev("document.documentElement.scrollHeight - innerHeight")
            down = {y: look(page, y) for y in stops(int(steps[0]) - 16, int(steps[1] - height))}
            away = [y for y, v in down.items() if not (v["preview"] and v["order"])]
            check("%s: preview and order button in view at every 300 px down the six steps (%d stops)" % (size, len(down)), not away,
                  [(y, down[y]["preview"], down[y]["order"]) for y in away][:6])
            all_ = dict(down)
            all_.update({y: look(page, y) for y in stops(0, int(end))})
            check("%s: never more than one preview, and no sideways scroll (%d stops)" % (size, len(all_)),
                  all(v["previews"] <= 1 and v["wide"] <= 0 for v in all_.values()), [(y, v["previews"], v["wide"]) for y, v in all_.items() if v["previews"] > 1 or v["wide"] > 0][:6])
            covered = {y: v["covered"] for y, v in all_.items() if v["covered"]}
            check("%s: the floating buttons cover no preview, price or order button, from the first screen on" % size, not covered, list(covered.items())[:4])
            idle = {y: v["idle"] for y, v in all_.items() if v["idle"]}
            check("%s: a floating button that is in nothing's way is there to use" % size, not idle, list(idle.items())[:4])
            if width < 1000:
                tops = [v for v in down.values()]
                check("%s: the bar stays at the top down the steps" % size, all(v["barTop"] is not None and abs(v["barTop"]) < 1 for v in tops), [v["barTop"] for v in tops][:6])
            if height < 480:
                check("%s: the bar takes no more than a third of the screen" % size, all(0 < v["bar"] <= height / 3 for v in down.values()), down[min(down)]["bar"])
            look(page, 0)
            shape = page.ev("""[[...document.querySelectorAll('#lcProofTitle span')].filter(e => e.getClientRects().length).map(e => e.textContent).join('|'),
              !!q('#lcStage').getClientRects().length, !!q('#lcPriceBig').getClientRects().length, !!q('#lcCta').getClientRects().length, !!q('.lc-mini').getClientRects().length]""")
            want = (["Live proof", True, True, True, False] if width >= 1000 else
                    ["Your order", False, True, True, True] if width <= 760 else ["Job specs", False, False, False, True])
            check("%s: the panel's title and what it holds" % size, shape == want, shape)
            if 872 <= width < 1000:
                beside = page.ev("q('#proof').getBoundingClientRect().left > q('.lc-col').getBoundingClientRect().right")
                check("%s: the job specs sit beside the steps" % size, beside)
            elif width < 872:
                below = page.ev("q('#proof').getBoundingClientRect().top > q('.lc-col').getBoundingClientRect().bottom")
                check("%s: the panel sits below the steps" % size, below)
            page.ev("window.scrollTo(0, %d); 1" % (steps[0] + 200))
            time.sleep(0.3)
            if width < 1000:
                page.ev("press(q('#lcMiniCta') || q('#lcCta')); 1" if width > 760 else "press('.lc-mini-btn'); 1")
                time.sleep(1.2)
                if width <= 760:
                    after = page.ev("[q('.lc-mini').getBoundingClientRect().bottom, q('#proof').getBoundingClientRect().top]")
                    check("%s: Review order brings the panel in under the bar" % size, after[0] - 1 <= after[1] < height * 0.6, after)
                    page.ev("press('#lcCta'); 1")
                time.sleep(0.3)
            else:
                page.ev("press('#lcCta'); 1")
                time.sleep(0.3)
            send = page.ev("(() => { const b = q('#lcForm button[type=submit]'); b.scrollIntoView({block: 'center'}); const r = b.getBoundingClientRect(); "
                           "return q('#lcSend').style.display !== 'none' && [0.05, 0.5, 0.95].every(f => b.contains(document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2))); })()")
            check("%s: the order button opens the send window, and nothing covers Send my design" % size, send)
            time.sleep(0.2)
            found = page.ev(CONTRAST)
            page.ev("press('#lcSendClose'); 1")
            check("%s: contrast 4.5:1 or better" % size, found["checked"] > 60 and not found["low"], found["low"][:6])
            stuck = page.ev("""qa(%s).filter(e => e.getClientRects().length && !e.disabled).filter(e => { e.focus(); return document.activeElement !== e; }).map(e => e.outerHTML.slice(0, 80))""" % json.dumps(CONTROLS))
            check("%s: every control on screen takes the keyboard focus" % size, not stuck, stuck[:5])
            check("%s: no page errors" % size, not page.errors(), page.errors())
    finally:
        page.size(1280, 900)


def sec_page(page):
    page.open()
    head = page.ev("""(() => { const a = (s, n) => { const e = q(s); return e ? e.getAttribute(n) : null; };
      const ld = JSON.parse(q('script[type="application/ld+json"]').textContent);
      return [document.title, a('meta[name=description]', 'content'), a('link[rel=canonical]', 'href'), a('meta[property="og:title"]', 'content'),
              a('meta[property="og:description"]', 'content'), a('meta[property="og:url"]', 'content'), a('meta[name="twitter:title"]', 'content'),
              a('meta[name="twitter:description"]', 'content'), ld.name, ld.description, ld.url]; })()""")
    check("page: title, description, canonical, Open Graph, Twitter and JSON-LD",
          head == [TITLE, DESCRIPTION, ADDRESS, TITLE, DESCRIPTION, ADDRESS, TITLE, DESCRIPTION, TITLE, DESCRIPTION, ADDRESS], head)
    check("page: the line under the title, and the line under the button",
          page.ev("q('.lc-hero .mp-hero-tagline').textContent === 'Design it, size it, send it to us.' && "
                  "q('.lc-cta-note').textContent === 'No payment now. We confirm the design and the price with you first.' && q('.lc-mini-btn').textContent === 'Review order'"))
    labels = []
    for steps in ("press('[data-fulfill=ship]')", "put('#lcHeight', '27')", "press('[data-fulfill=install]')", "press('[data-type=other]')"):
        page.ev(steps + "; 1")
        labels.append(page.ev("snap().button"))
    check("page: the button's four labels", labels == ["Request this order", "Get a shipping quote", "Book install", "Ask for a quote"], labels)
    check("page: no Checkout and no Add to cart", not page.ev("/check ?out|add to cart/i.test(document.body.innerText)"))
    check("page: it has the site's header, footer, icons and chatbot",
          page.ev("!!q('nav, header') && !!q('footer') && !!q('svg symbol') && !!q('#chemcalc-chatbot') && !!q('script[src=\"/global-auth.js\"]')"))
    order = [a.strip() for a in re.findall(r">([^<>]+)</a>", (SITE / "Library" / "nav.lbi").read_text(encoding="utf-8"))]
    check("page: the menu holds Lettering between Kits and About",
          "Lettering" in order and order[order.index("Lettering") - 1:order.index("Lettering") + 2] == ["Kits", "Lettering", "About"], order)
    check("page: the menu marks it as the current page",
          page.ev("qa('#mainNav a[aria-current=page]').map(a => a.textContent.trim())") == ["Lettering"])
    wrong = []
    for p in sorted(SITE.glob("*.html")) + sorted(SITE.glob("Library/*.lbi")) + [SITE / "sitemap.xml", SITE / "llms.txt"]:
        if not p.is_file() or p.name == "lettering.html":
            continue
        text = p.read_text(encoding="utf-8", errors="replace")
        menu = 'id="mainNav"' in text
        if text.count("lettering.html") != (1 if menu else 0):
            wrong.append([p.name, text.count("lettering.html"), menu])
    check("page: every page with the menu links to it there once; nothing else links to it, sitemap.xml and llms.txt included", not wrong, wrong)
    check("page: the height and width boxes use the monospaced font",
          page.ev("['#lcHeight', '#lcWidth'].every(s => /mono/i.test(getComputedStyle(q(s)).fontFamily))"))
    also = [p.name for p in sorted(SITE.glob("*.html")) + sorted(SITE.glob("*.js")) + sorted(SITE.glob("*.css"))
            if p.name not in ("lettering.html", "lettering.js") and re.search(r"lettering-fonts|lettering\.js", p.read_text(encoding="utf-8", errors="replace"))]
    check("page: no other page, script or style loads the lettering fonts or script", not also, also)
    check("page: no page errors", not page.errors(), page.errors())


def sec_access(page):
    def contrast(label):
        time.sleep(0.3)
        found = page.ev(CONTRAST)
        check("access: contrast 4.5:1 or better, %s (%d texts)" % (label, found["checked"]), found["checked"] > 100 and not found["low"], found["low"][:6])

    try:
        for width, height, phone in ((1280, 900, False), (375, 667, True)):
            page.size(width, height, phone)
            page.open()
            contrast("the default design at %d px" % width)
            page.ev("put('#lcTextMulti', 'Sea \\u2605'); 1")
            contrast("with a missing character at %d px" % width)
            page.ev("put('#lcTextMulti', 'Sea'); put('#lcHeight', '1'); press(qa('#lcPalette .lc-swatch')[5]); press('[data-shadow=on]'); 1")
            contrast("with the size message, a color warning and a shadow at %d px" % width)
            page.ev("press('[data-type=reg]'); press('[data-fulfill=ship]'); 1")
            contrast("on a shipped registration number at %d px" % width)
            page.ev("press('[data-material=print]'); 1")
            contrast("with the question open at %d px" % width)
            page.ev("press('#lcConfirmOk'); press('#lcCta'); 1")
            contrast("with the send window open at %d px" % width)
    finally:
        page.size(1280, 900)

    page.open()
    page.ev("press('[data-shadow=on]'); 1")
    stuck = page.ev("""qa(%s).filter(e => e.getClientRects().length && !e.disabled).filter(e => { e.focus(); return document.activeElement !== e; }).map(e => e.outerHTML.slice(0, 80))""" % json.dumps(CONTROLS))
    check("access: every control takes the keyboard focus", not stuck, stuck[:5])
    unnamed = page.ev("""qa(%s).concat(qa('#lcForm button, #lcForm input:not([type=hidden]), #lcForm textarea:not([hidden]), #lcSendClose'))
      .filter(e => !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.textContent.trim() || (e.labels && e.labels.length))).map(e => e.outerHTML.slice(0, 80))""" % json.dumps(CONTROLS))
    check("access: every control has a name", not unnamed, unnamed[:5])

    try:
        for width, height, phone in ((390, 664, True), (820, 1180, False)):
            page.size(width, height, phone)
            page.open()
            page.ev("q('[data-type]').focus(); 1")
            under = []
            for _ in range(70):
                page.key("Tab", "Tab", 9)
                found = page.ev("(() => { const e = document.activeElement, bar = q('.lc-mini'); if (!e || bar.contains(e) || !q('.lc-col').contains(e)) return null; "
                                "return e.getBoundingClientRect().top < bar.getBoundingClientRect().bottom - 1 ? e.outerHTML.slice(0, 60) : null; })()")
                if found:
                    under.append(found)
            check("access: at %d px no control reached with Tab is left under the bar" % width, not under, under[:4])
    finally:
        page.size(1280, 900)

    page.open()
    page.ev("q('#lcCta').focus(); 1")
    page.key("Enter", "Enter", 13)
    seen = [page.ev("document.activeElement.id || document.activeElement.textContent.trim()")]
    for _ in range(7):
        page.key("Tab", "Tab", 9)
        seen.append(page.ev("document.activeElement.id || document.activeElement.textContent.trim()"))
    check("access: the send window opens on the name and holds the focus",
          seen[:7] == ["lcSendName", "lcSendEmail", "lcSendPhone", "lcSendZip", "lcSendMessage", "Send my design", "lcSendClose"] and seen[7] == "lcSendName", seen)
    page.key("Escape", "Escape", 27)
    check("access: Escape closes it and hands the focus back", page.ev("q('#lcSend').style.display === 'none' && document.activeElement.id === 'lcCta'"))
    page.ev("q('[data-material=print]').focus(); 1")
    page.key("Enter", "Enter", 13)
    held = page.ev("document.activeElement.id")
    page.key("Escape", "Escape", 27)
    check("access: the question opens on Cancel and hands the focus back",
          held == "lcConfirmCancel" and page.ev("document.activeElement.dataset.material") == "print", held)
    page.key("Enter", "Enter", 13)
    page.key("Tab", "Tab", 9)
    page.key("Enter", "Enter", 13)
    check("access: the question can be answered by keyboard", page.ev("snap().material") == "print")
    check("access: no page errors", not page.errors(), page.errors())


SECTIONS = {"sizes": sec_sizes, "spacing": sec_spacing, "sent": sec_sent, "links": sec_links, "old": sec_old, "driving": sec_driving,
            "films": sec_films, "blocked": sec_blocked, "hostile": sec_hostile, "fonts": sec_fonts,
            "question": sec_question, "layout": sec_layout, "page": sec_page, "access": sec_access}


def main():
    wanted = list(SECTIONS)
    if "--only" in sys.argv:
        wanted = sys.argv[sys.argv.index("--only") + 1].split(",")
        unknown = [n for n in wanted if n not in SECTIONS]
        if unknown:
            raise SystemExit("unknown section: " + ", ".join(unknown))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    page = Page("http://127.0.0.1:%d" % server.server_address[1])
    try:
        for name in wanted:
            print("=== %s ===" % name, flush=True)
            try:
                SECTIONS[name](page)
            except Exception as error:     # a section that stops part way is a failure, and the others still run
                check("%s: the section ran to its end" % name, False, "%s: %s" % (type(error).__name__, str(error)[:400]))
    finally:
        page.br.close()
        server.shutdown()
    print("\n%d of %d checks passed" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    sys.exit(main())
