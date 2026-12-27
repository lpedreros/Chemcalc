"""Lettering Creator checks: the real testing/lettering.html runs in headless Chrome/Edge. Nothing is ever sent to
formspree.io or to the shop's function. A proxy setting of the browser keeps every request for formspree.io on this
computer, and a post of the form is either stopped in the page, where the check reads new FormData(form), or pointed at
a slow stand-in on the check's own server, which counts the posts. The function is stood in for inside the page, and
each page load shows that the stand-in is the one in use before anything is clicked.

    python tools/verify/lettering_check.py                        every section
    python tools/verify/lettering_check.py --only sizes,links     some sections

sizes     every design in lettering_expected.json: width, height and capital-letter height within 0.5 percent, the price,
          the price line, the ZIP note and the button (one $5 step is accepted when the sizes are within 0.5 percent,
          and is printed)
spacing   the same designs in a browser whose canvas has no letterSpacing setting
sent      the fields sent for a shipped order, an install, a shipping quote and other lettering; the required fields
once      one request for any number of quick clicks; a second send after Back, after the window is opened again and
          8 seconds after a send that never left
blank     a required box holding only spaces stops the send; an optional one does not
say       the status line screen readers hear: the size and price, once, a second after the last change
words     the wording of the color and character messages and of the count of cut layers
links     a design link opens the same design, for all four pieces; a link holds no contact details
old       design links made by an earlier build of the page open the same designs
driving   the ZIP code and the measuring visit: the travel prices, the totals and the field sent for each
order     several pieces: add, edit, remove, the limit, the totals, reload and a design link beside a kept order
send      the body posted to the shop's function, the thank-you, and the form post when the function fails, refuses
          or does not answer
pay       ordering and paying a shipped order, and the pay page, lettering-pay.html, at desktop and phone width;
          --shots FOLDER also saves pictures of them
skip      skipping the measuring visit: the confirmation, going back, and a size changed after confirming
stock     the in-stock colors from the shop's list, and the built-in list without one
films     the film each color of an order is cut from
blocked   a color a design of more than one color is not offered in: the order buttons are off and say why
hostile   damaged and edited links; the saved design; contact details are not stored
fonts     a character the font does not have, in each of the 16 fonts; empty text; a font file that does not load
question  the question between cut and printed vinyl, both ways
layout    phone, tablet and desktop sizes: preview and order button in view down the six steps, never two previews,
          no sideways scroll, no console errors, contrast and keyboard; the floating buttons cover no preview,
          price, order button or add button
page      button labels, page head, the menu item, the links to the page, its listings and the cookie item
services  the lettering card of the services page: where its button leads, how it lines up, its link's contrast
access    text contrast 4.5:1 or better; keyboard: every control takes focus and is not left under the bar, the
          windows hold the focus and hand it back

Stdlib only. Needs Chrome or Edge (CHEMCALC_BROWSER overrides the path). CHEMCALC_SITE points it at another tree.
Serves the site folder itself; DevTools port 9379. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import base64, http.server, json, os, re, subprocess, threading, time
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
addEventListener('pageshow', e => { window.__persisted = e.persisted; });
// every submit the page lets through is stopped and read here, unless the check has pointed the form at its stand-in
addEventListener('submit', e => { if (window.__live || e.defaultPrevented) return; e.preventDefault(); __sent.push([...new FormData(e.target)]); });
// a post the page makes itself is stopped and read the same way
const __post = HTMLFormElement.prototype.submit;
HTMLFormElement.prototype.submit = function () { if (window.__live) return __post.call(this); __sent.push([...new FormData(this)]); };
// the shop's function: every client the page makes answers from __reply, inside the page
window.__calls = []; window.__reply = {order: 'fail', stock: 'fail'};
try { Object.assign(__reply, JSON.parse(sessionStorage.getItem('standIn') || '{}')); window.__quick = !!sessionStorage.getItem('quick'); } catch (e) {}
window.__standIn = {invoke(name, options) {
  const body = JSON.parse(JSON.stringify(options.body)); __calls.push([name, body]);
  let reply = __reply[body.action === 'stock' || __reply[body.action] !== undefined ? body.action : 'order'];
  if (Array.isArray(reply)) reply = reply.length > 1 ? reply.shift() : reply[0];
  if (reply && reply.refuse) return Promise.resolve({data: null, error: {message: 'stand-in', context: new Response(JSON.stringify({error: reply.error}), {status: reply.refuse})}});
  if (reply === 'never') return new Promise(() => {});
  if (reply === 'throw') return Promise.reject(new Error('stand-in'));
  return Promise.resolve(reply === 'fail' ? {data: null, error: {message: 'stand-in'}} : {data: reply, error: null});
}};
(() => { let lib; Object.defineProperty(window, 'supabase', {configurable: true, get: () => lib, set: value => {
  lib = value && value.createClient ? {createClient: (...a) => { const client = value.createClient(...a);
    Object.defineProperty(client, 'functions', {configurable: true, get: () => __standIn}); return client; }} : value;
}}); })();
// the 20 or 30 seconds the page waits for an answer, and the 3 between two looks at a payment, pass quickly when asked
const __later = window.setTimeout; window.__waits = [];
window.setTimeout = (run, ms, ...more) => { if (ms === 20000 || ms === 30000) { __waits.push(ms); if (window.__quick) ms = 300; } if (ms === 3000 && window.__quick) ms = 100;
  return __later.call(window, run, ms, ...more); };
window.tick = () => new Promise(done => __later.call(window, done, 30));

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
  const roots = ['.lc-hero', 'main', '#florida-life', '#rules', '#lcConfirm', '#lcSkip', '#lcSend'].map(s => document.querySelector(s));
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
SLOW = 1.5   # seconds the stand-in for the form service takes to answer


class Stand(sip.Site):
    """The site, and in place of the form service an address that counts each post and answers slowly."""
    posts = []
    no_store = True   # False lets the browser keep a page in memory for Back

    def end_headers(self):
        if Stand.no_store:
            self.send_header("Cache-Control", "no-store")
        http.server.SimpleHTTPRequestHandler.end_headers(self)

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        Stand.posts.append(self.path)
        time.sleep(SLOW)
        body = b"<!doctype html><title>Sent</title><p>Sent</p>"
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:     # the browser left before the answer
            pass


PROBE_ADDRESS = "http://form-probe.invalid/probe"


def hold(port):
    """Browser setting that keeps every request for the form service on this computer. A stand-in name leads to this
    server instead, which shows the setting is in force."""
    pac = ("function FindProxyForURL(url,host){if(host==='formspree.io')return 'PROXY 127.0.0.1:9';"
           "if(host==='form-probe.invalid')return 'PROXY 127.0.0.1:%d';return 'DIRECT';}" % port)
    flag = "--proxy-pac-url=data:application/x-ns-proxy-autoconfig;base64," + base64.b64encode(pac.encode()).decode()
    os.environ["CHEMCALC_BROWSER_FLAGS"] = (os.environ.get("CHEMCALC_BROWSER_FLAGS", "") + " " + flag).strip()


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
        if not keep:                  # cleared from a plain file of the site, so the next page cannot read what was there
            self.br.ws.call("Page.navigate", {"url": self.base + "/llms.txt"})
            self._until("location.pathname === '/llms.txt' && document.readyState === 'complete'", "open a plain file")
            self.br.ev("localStorage.clear(); 1")
            self.leave()
        self.br.ws.call("Page.navigate", {"url": "%s/%s%s" % (self.base, page, fragment)})
        self._until("document.readyState === 'complete' && !!window.lcForm && "
                    "[...document.fonts].filter(f => f.family.includes('LC ') && f.status === 'loaded').length === %d" % fonts, "become ready")
        time.sleep(0.25)
        if page == "lettering.html" and not self.br.ev("typeof _sb === 'object' && !!_sb && _sb.functions === window.__standIn"):
            raise RuntimeError("the stand-in for the shop's function is not the one in use")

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


# Letter spacing changes the letters a font shapes, so designs that have it are sent in every font and measured as the server does.
SPACED_TEXTS = (("Sea", 0.16), ("Aquaholic", 0.16), ("Salty Dog", 0.06), ("Reel Therapy", -0.04))
SEND_SPACED = r"""(async (font, text, sp) => {
  location.hash = '#d=' + b64({v: 1, t: 'name', d: 0, f: 'anton', sp: sp, al: 'center', m: 'cast', c: '#141414', c2: '#141414', fm: 'solid', o: [],
    sh: [0, 'hard', 'br', 'mid', 'medium', '#141414'], hu: '#F3F4F1', cap: 4, sx: 1, lk: 1, q: 1, fu: 'ship', in: 0, x: text});
  await tick();
  press(fontButton(font));
  press('#lcCta');
  put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test');
  q('#lcCheckOk').checked = true;
  const before = __calls.length;
  q('#lcForm button[type=submit]').click();
  for (let i = 0; i < 100 && (__calls.length === before || q('#lcDone').hidden); i++) await tick();
  const body = __calls.length > before ? __calls[__calls.length - 1][1] : null;
  press('#lcDoneClose');
  return body && body.checked === true && body.pieces.length === 1 && body.pieces[0].design.sp === sp ? body.pieces[0] : null;
})(%s, %s, %s)"""


def spaced(page):
    page.open()
    page.ev("__reply.order = {number: 1, kind: 'order'}; 1")
    pieces = []
    for font in NOT_IN:
        for text, spacing in SPACED_TEXTS:
            got = page.ev(SEND_SPACED % (json.dumps(font), json.dumps(text), spacing), True)
            if got:
                pieces.append(dict(got, label="%s %r at %s" % (font, text, spacing)))
    done = subprocess.run(["node", str(HERE / "lettering_shown.mjs")], input=json.dumps(pieces), capture_output=True, text=True, encoding="utf-8", cwd=HERE, timeout=120)
    found = json.loads(done.stdout) if done.returncode == 0 else {"bad": [done.stderr[-400:]], "worst": 0}
    check("sizes: with letter spacing in all %d fonts, the server takes the size and price the page sends" % len(NOT_IN),
          len(pieces) == len(NOT_IN) * len(SPACED_TEXTS) and not found["bad"], [len(pieces), len(found["bad"])] + found["bad"][:8])
    print("      %d spaced designs; largest size difference %.3f percent" % (len(pieces), found["worst"]))


def sec_sizes(page):
    table(page, "sizes")
    spaced(page)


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


UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
# the end of every posted form: the order's id and what the shop has to do by hand
TRACE = [("orderId", ""), ("note", "Not on the board, and vinyl not taken off: add it by hand.")]


def same_fields(want, got):
    """Names in order and values equal; measured sizes may differ by 0.5 percent. Returns what differs."""
    names = [k for k, _ in got or []]
    if names != [k for k, _ in want] + ["designLink"]:
        return "fields sent: %s" % names
    bad = []
    for (name, value), (_, sent) in zip(want, got):
        if name == "orderId":
            ok = bool(UUID.match(sent))
        elif name == "size":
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
        page.ev(TICK + "press('#lcForm button[type=submit]'); 1")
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
        ("driving", "$25"), ("measuring", "$75, driving included")] + TRACE + [("message", "Please call in the morning.")]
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
                                        "Ship it to me", "$125") + [("shipping", "$15")] + [TRACE[0], ("note", "Not paid. " + TRACE[1][1])]
    check("sent: a shipped order sends exactly these fields and leaves out the blank phone, ZIP and message", not same_fields(want, got), same_fields(want, got))

    page.open()
    page.ev("press('[data-fulfill=ship]'); press('.lc-remove'); put('#lcHeight', '27'); 1")
    got = send()
    want = lead("Shipping quote") + body("Boat name", "Second Wind", "147.12 in wide × 27 in tall, capital letters 24.97 in", "Letters: Navy (220-27)",
                                         "Ship it to me", "$805") + [("shipping", "Quoted for lettering over 24 in tall")] + TRACE
    check("sent: a shipping quote sends exactly these fields", not same_fields(want, got), same_fields(want, got))

    page.open()
    page.ev("press('[data-type=other]'); press('[data-fulfill=ship]'); press('.lc-remove'); press('#lcInside'); 1")
    got = send()
    want = lead("Custom quote") + body("Other lettering", "Open daily\n9 am to 5 pm", "36.05 in wide × 16.3 in tall, capital letters 6 in",
                                       "Letters: Navy (220-27)", "Ship it to me", "Custom quote", inside="Yes") + TRACE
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
                "put('#lcSendZip', '32780'); " + TICK + "press('#lcForm button[type=submit]'); 1")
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


FIELD = """(async () => { press('#lcCta'); put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); put('#lcSendPhone', '321-555-0100');
  if (%s !== null) put('#lcSendZip', %s); if (!q('#lcPaying').hidden) q('#lcCheckOk').checked = true; const before = __sent.length; press('#lcForm button[type=submit]'); await tick();
  const got = __sent.length > before ? __sent[__sent.length - 1] : null; press('#lcSendClose');
  return got && {names: got.map(f => f[0]), driving: Object.fromEntries(got).driving || '', measuring: Object.fromEntries(got).measuring || ''}; })()"""
NOTE = "q('#lcZipNote') && !q('#lcZipNote').hidden ? q('#lcZipNote').textContent : ''"
LINE = "q('#lcPriceLine').hidden ? '' : q('#lcPriceLine').textContent"
BEFORE = ("Measuring visit: $75, driving included. Driving to install: $25 from Titusville to Daytona Beach, $75 for Ormond Beach, "
          "Port St. John, Cocoa, Rockledge, Cocoa Beach, Merritt Island and Cape Canaveral.")
OUTSIDE = "This is outside our usual area, so we will quote the travel. We can also ship it to you."
# the body text of the delivery step, and the two terms lines under the proof
STEP = ("We measure on site first and confirm the size before we cut. The measuring visit is $75, driving included. Install extras, "
        "if your boat needs them (removal of old lettering, repairs and prep), are $100 per hour. Outside Cape Canaveral to Ormond Beach, "
        "we quote the travel.")
SHOWN = "(s => [...q(s).childNodes].filter(n => !n.hidden).map(n => n.textContent).join('').trim())"


def sec_driving(page):
    page.open()
    page.ev("press('.lc-remove'); put('#lcWidth', '30'); 1")
    got = [page.ev("q('#lcPriceBig').textContent"), page.ev(NOTE), page.ev(LINE)]
    check("driving: before a ZIP code, the note gives the visit and both drive prices, and an install shows no total", got == ["$235", BEFORE, ""], got)
    got = page.ev(SHOWN + "('#lcZipBlock .lc-body')")
    check("driving: the step says what is measured, what the visit costs and what the extras cost", got == STEP, got)
    terms = page.ev("q('#lcPriceLine2').textContent")
    check("driving: the terms under the proof leave the visit and the drive to their own lines",
          terms == "Removal of old lettering, repairs and prep, if needed, at $100 per hour. Jobs over $500 need half down to book. The rest is due when it's installed.", terms)
    for zip_, drive in (("32127", 25), ("32780", 25), ("32174", 75), ("32922", 75)):
        page.ev("put('#lcZip', '%s'); 1" % zip_)
        got = [page.ev(NOTE), page.ev(LINE)]
        want = ["Measuring visit: $75, driving included.\nDriving to install: $%d." % drive,
                "+ $75 measuring visit + $%d driving to install. Total $%d before tax." % (drive, 235 + 75 + drive)]
        check("driving: %s shows $%d to drive, and the total with the visit" % (zip_, drive), got == want, got)
        page.ev("press('#lcMeasureSkip'); 1")
        got = [page.ev(NOTE), page.ev(LINE)]
        want = ["Driving to install: $%d." % drive, "+ $%d driving to install. Total $%d before tax." % (drive, 235 + drive)]
        check("driving: %s without measuring charges the drive alone" % zip_, got == want, got)
        page.ev("press('#lcMeasureVisit'); 1")
    for label, zip_, want in (("a ZIP code outside the area", "32720", [OUTSIDE, "+ travel, quoted for this ZIP code."]),
                              ("four digits", "3278", [BEFORE, ""])):
        page.ev("put('#lcZip', '%s'); 1" % zip_)
        got = [page.ev(NOTE), page.ev(LINE)]
        check("driving: %s shows its note and price line" % label, got == want, got)
    page.ev("put('#lcZip', '32780'); 1")
    sent = page.ev(FIELD % ("null", "null"), True)
    check("driving: an install in the area sends the drive and the visit, each in its own field after the price",
          sent and [sent["driving"], sent["measuring"]] == ["$25", "$75, driving included"]
          and sent["names"].index("price") < sent["names"].index("driving") < sent["names"].index("measuring"), sent)
    sent = page.ev(FIELD % ('"32720"', '"32720"'), True)
    check("driving: an install outside the area sends that the travel is to be quoted, and no visit price",
          sent and sent["driving"] == "Outside our usual area, to be quoted" and "measuring" not in sent["names"], sent)
    check("driving: the ZIP typed in the window shows its note on the page", page.ev(NOTE) == OUTSIDE, page.ev(NOTE))
    check("driving: an install has no please-measure line", page.ev("q('#lcShipText').hidden"))
    page.ev("put('#lcZip', '32129'); press('[data-fulfill=ship]'); 1")
    sent = page.ev(FIELD % ("null", "null"), True)
    check("driving: a shipped order shows no drive and no visit, and sends neither",
          page.ev(NOTE) == "" and "driving" not in page.ev(LINE) and sent and not {"driving", "measuring"} & set(sent["names"]), sent)
    got = page.ev("q('#lcShipText').hidden ? '' : q('#lcShipText').textContent")
    check("driving: a shipped order asks to measure first", got == "Please measure first. We make it at the size you pick.", got)
    check("driving: no page errors", not page.errors(), page.errors())


# "Your order": whether it shows, each row (title, text, size and price, current) and the lines under the rows
BOX = """(() => ({shown: !q('#lcYours').hidden, rows: qa('#lcItems .lc-item').map(r => [r.querySelector('.lc-item-title').textContent,
  r.querySelector('.lc-item-text').textContent, r.querySelector('.lc-item-meta').textContent, r.getAttribute('aria-current') === 'true']),
  sums: qa('#lcSums li').map(l => l.textContent)}))()"""
TYPE_TEXT = "put(q('#lcTextMultiRow').hidden ? '#lcTextSingle' : '#lcTextMulti', %s); 1"
# the boat name of the order's check values: one color, 24 in wide, shipped
NAME_80 = "press('[data-fulfill=ship]'); press('.lc-remove'); put('#lcWidth', '24'); 1"


def add(page, text):
    page.ev("press('#lcAdd'); 1")
    if text:
        page.ev(TYPE_TEXT % json.dumps(text))


def price(page):
    return [page.ev("q('#lcPriceBig').textContent"), page.ev(LINE)]


def sec_order(page):
    page.open()
    check("order: one piece shows no order box, and a line offers more pieces",
          page.ev("q('#lcYours').hidden && q('#lcAdd').textContent === 'Add another piece' && "
                  "qa('.lc-order p').some(p => p.textContent === 'Need registration numbers or a hailing port too? Add another piece.')"))
    page.ev(NAME_80)
    check("order: the boat name alone is $80", price(page)[0] == "$80", price(page))
    page.ev("q('#lcAdd').focus(); 1")
    page.key("Enter", "Enter", 13)
    now = page.ev("snap()")
    check("order: adding by keyboard starts a registration number with the same font, vinyl and delivery, no text, and the focus in its box",
          [now["type"], now["font"].split()[0], now["material"], now["fulfill"], now["text"]] == ["reg", "Anton", "cast", "ship", ""]
          and page.ev("document.activeElement.id") == "lcTextSingle", [now, page.ev("document.activeElement.id")])
    time.sleep(1.4)
    said = page.ev("q('#lcSay').textContent")
    check("order: the status line says the piece was added", said.startswith("Piece 2 added, registration number. Type its text."), said)
    page.ev(TYPE_TEXT % '"FL 1234 AB"')
    box = page.ev(BOX)
    check("order: the order lists both pieces with text, size and price",
          [r[:2] for r in box["rows"]] == [["1. Boat name", "Second Wind"], ["2. Registration number", "FL 1234 AB"]]
          and [r[2].split(" · ")[1] for r in box["rows"]] == ["$80", "$75"] and [r[3] for r in box["rows"]] == [False, True], box)
    check("order: shipped, $80 and $75 come to $135, plus $15 once: $150",
          price(page) == ["$135", "+ $15 shipping and handling. Total $150 before tax."]
          and box["sums"] == ["Same order: -$20", "Shipping and handling: $15", "Total: $150 before tax"], [price(page), box["sums"]])
    check("order: a shipped order that is fully priced is ordered and paid", page.ev("q('#lcCta').textContent") == "Order and pay")

    page.ev("press('[data-fulfill=install]'); 1")
    check("order: installed without a ZIP code, there is no total", price(page) == ["$315 to $365", ""] and page.ev(BOX)["sums"] == ["Same order: -$20"],
          [price(page), page.ev(BOX)["sums"]])
    page.ev("put('#lcZip', '32127'); 1")
    want = ["$315 to $365", "+ $75 measuring visit + $25 driving to install. Total $415 to $465 before tax."]
    sums = ["Same order: -$20", "Measuring visit: $75, driving included", "Driving to install: $25", "Total: $415 to $465 before tax"]
    check("order: installed at 32127, $315 to $365, the visit and the drive once each: $415 to $465",
          price(page) == want and page.ev(BOX)["sums"] == sums, [price(page), page.ev(BOX)["sums"]])
    page.ev("press('#lcMeasureSkip'); 1")
    sums = ["Same order: -$20", "Driving to install: $25", "Total: $340 to $390 before tax"]
    check("order: without measuring the visit drops out", page.ev(BOX)["sums"] == sums, page.ev(BOX)["sums"])
    page.ev("press('#lcMeasureVisit'); press('#lcItems .lc-item [data-act=edit]'); 1")
    now = page.ev("snap()")
    check("order: Edit opens the first piece, installed like the rest", [now["type"], now["text"], now["fulfill"]] == ["name", "Second Wind", "install"]
          and [r[3] for r in page.ev(BOX)["rows"]] == [True, False], now)
    page.ev("press('[data-fulfill=ship]'); 1")

    add(page, "")
    now = page.ev("snap()")
    check("order: the third piece is a hailing port", now["type"] == "port", now)
    page.ev("press('[data-type=other]'); " + TYPE_TEXT % '"No wake"')
    big, line = price(page)
    check("order: a custom quote piece reads Custom quote, and the total says so",
          page.ev(BOX)["rows"][2][2].endswith("Custom quote") and big == "$135 + custom quote"
          and "Total: $150 + custom quote" in page.ev(BOX)["sums"] and page.ev("q('#lcCta').textContent") == "Ask for a quote", [big, line, page.ev(BOX)])
    page.ev("press(qa('#lcItems [data-act=remove]')[2]); 1")
    check("order: Remove takes a piece out", [r[0] for r in page.ev(BOX)["rows"]] == ["1. Boat name", "2. Registration number"], page.ev(BOX))

    page.ev("press('#lcItems [data-act=edit]'); put('#lcHeight', '20'); 1")
    check("order: shipping is charged once, at the highest rate a piece needs", "Shipping and handling: $25" in page.ev(BOX)["sums"], page.ev(BOX))
    page.ev("put('#lcHeight', '27'); 1")
    check("order: a piece that needs a shipping quote makes the order one",
          "Shipping and handling: quoted" in page.ev(BOX)["sums"] and not [s for s in page.ev(BOX)["sums"] if s.startswith("Total")]
          and page.ev("q('#lcCta').textContent") == "Get a shipping quote", page.ev(BOX))
    page.ev("put('#lcWidth', '24'); 1")

    for n in range(4):
        add(page, "Piece %d" % (n + 3))
    box = page.ev(BOX)
    full = page.ev("[q('#lcAdd').textContent, q('#lcAdd').disabled, q('#lcMiniAdd').disabled]")
    check("order: six pieces fill the order", len(box["rows"]) == 6 and full == ["Up to 6 pieces", True, True], [len(box["rows"]), full])
    for _ in range(4):
        page.ev("press(qa('#lcItems [data-act=remove]')[5] || qa('#lcItems [data-act=remove]')[qa('#lcItems .lc-item').length - 1]); 1")
    before = page.ev(BOX)
    time.sleep(0.5)
    page.open(keep=True)
    after = page.ev(BOX)
    check("order: reloading shows the order as it was", len(after["rows"]) == 2 and after == before, [before, after])

    page.open(encode({"v": 1, "t": "port", "x": "From a link"}), keep=True)
    got = page.ev("[textBox().value, q('#lcLoose').hidden, qa('#lcItems .lc-item').length, qa('#lcSums li').length, q('#lcPriceBig').textContent]")
    check("order: a design link opens its one piece beside the order, which is listed and left alone",
          got[:4] == ["From a link", False, 2, 0], got)
    page.ev("press('#lcBack'); 1")
    check("order: Back to your order restores it", page.ev(BOX) == before and page.ev("q('#lcLoose').hidden"), page.ev(BOX))
    check("order: no page errors", not page.errors(), page.errors())


TICK = "if (!q('#lcPaying').hidden) q('#lcCheckOk').checked = true; "
FORM = ("press('#lcCta'); put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); "
        "put('#lcSendPhone', '321-555-0100'); put('#lcSendMessage', 'Please call in the morning.'); " + TICK + "1")
WINDOW = """(() => ({title: q('#lcSendTitle').textContent, done: q('#lcDone').hidden ? '' : q('#lcDoneText').textContent,
  form: !q('#lcForm').hidden, open: q('#lcSend').style.display !== 'none', focus: document.activeElement.id,
  path: location.pathname, sent: __sent.length}))()"""
STORED = "localStorage.getItem('chemcalc-lettering-order')"


def two_pieces(page, reply="fail"):
    page.open()
    page.ev(NAME_80)
    add(page, "FL 1234 AB")
    page.ev("__reply.order = %s; 1" % json.dumps(reply))
    page.ev(FORM)


def calls(page):
    return page.ev("__calls.filter(c => c[1].action === 'order')")


# what the thank-you ends with when the tick was sent and there is nothing to pay
NOTHING_YET = " Nothing to pay yet. We will confirm the price with you first."


def sec_send(page):
    submit = "press('#lcForm button[type=submit]'); 1"
    two_pieces(page, {"number": 1001, "kind": "order"})
    page.ev(submit)
    time.sleep(0.2)
    got = calls(page)
    body = got[0][1] if got else {}
    pieces = body.get("pieces", [])
    check("send: one order goes to lettering-order with the contact details and each piece as shown",
          len(got) == 1 and got[0][0] == "lettering-order" and bool(UUID.match(body.get("id", "")))
          and [body.get(k) for k in ("name", "email", "phone", "zip", "message", "fulfill", "skipMeasure")]
          == ["Pat Sample", "pat@example.test", "321-555-0100", "", "Please call in the morning.", "ship", False] and "confirmed" not in body and body.get("checked") is True
          and [(p["design"]["t"], p["design"]["x"], p["design"]["fu"], p["price"], p["ship"]) for p in pieces]
          == [("name", "Second Wind", "ship", "$80", "$15"), ("reg", "FL 1234 AB", "ship", "$75", "$15")]
          and all(re.match(r"^[\d.]+ x [\d.]+ in$", p["size"]) and re.match(r"^[\d.]+ in$", p["capitals"]) for p in pieces), got)
    seen = page.ev(WINDOW)
    check("send: the window thanks them with the order number, and the page stays",
          seen["title"] == "Thanks, Pat." and seen["done"] == "We have your order, number L-1001. A confirmation is on its way to pat@example.test." + NOTHING_YET
          and not seen["form"] and seen["open"] and seen["focus"] == "lcDoneClose" and seen["path"] == "/lettering.html" and seen["sent"] == 0, seen)
    page.ev("press('#lcDoneClose'); 1")
    got = page.ev("[q('#lcSend').style.display, q('#lcYours').hidden, %s, textBox().value]" % STORED)
    check("send: after a send the order is empty again and the piece on screen stays", got == ["none", True, None, "FL 1234 AB"], got)
    page.ev("press('#lcCta'); 1")
    seen = page.ev(WINDOW)
    check("send: the window opens on an empty form again",
          seen["form"] and seen["title"] == "Order and pay" and seen["done"] == "" and page.ev("q('#lcSendName').value + q('#lcCheckOk').checked") == "false", seen)

    two_pieces(page, {"number": 1002, "kind": "request"})
    page.ev(submit)
    time.sleep(0.2)
    got = page.ev(WINDOW)["done"]
    check("send: a price request is called a request", got == "We have your request, number L-1002. A confirmation is on its way to pat@example.test." + NOTHING_YET, got)

    for label, reply, quick in (("fails", "fail", False), ("cannot be reached", "throw", False),
                                ("answers without a number", {"error": "no"}, False), ("does not answer", "never", True)):
        two_pieces(page, reply)
        page.ev("window.__quick = %s; %s" % (json.dumps(quick), submit))
        time.sleep(0.8 if quick else 0.2)
        form = dict(page.sent() or [])
        written = form.get("order", "")
        got = calls(page)
        links = [decode(l.split()[-1]) for l in written.split("\n") if l.startswith("Design: ")]
        check("send: when the function %s, the form posts the same order with every piece written out" % label,
              len(got) == 1 and page.ev("__sent.length") == 1 and "Piece 1 of 2\nBoat name: Second Wind" in written
              and "Piece 2 of 2\nRegistration number: FL 1234 AB" in written and "Same order: -$20\nTotal: $150 before tax" in written
              and [d.get("x") for d in links] == ["Second Wind", "FL 1234 AB"] and form.get("price") == "$150 before tax"
              and form.get("shipping") == "$15" and form.get("orderId") == got[0][1]["id"] and form.get("note") == "Not paid. " + TRACE[1][1]
              and not {"text", "piece", "designLink"} & set(form), [len(got), form])
        if quick:
            check("send: the wait for an answer is 30 seconds when the order is paid", page.ev("__waits") == [30000], page.ev("__waits"))
    check("send: a failed send keeps the order", page.ev("qa('#lcItems .lc-item').length") == 2 and page.ev(STORED) is not None)
    kept = page.ev(STORED) or ""
    check("send: nothing typed in the window is kept in the browser", not any(c in kept for c in CONTACT + ("321-555-0100",)), kept[:200])
    first = calls(page)[0][1]["id"]
    page.ev("press('#lcSendClose'); " + FORM)
    page.ev(submit)
    time.sleep(0.6)
    same = calls(page)[-1][1]["id"]
    page.ev("press('#lcSendClose'); put('#lcWidth', '20'); " + FORM)
    page.ev(submit)
    time.sleep(0.6)
    changed = calls(page)[-1][1]["id"]
    check("send: the same order sent again keeps its id, and a changed one gets a new id", first == same and changed != same, [first, same, changed])

    two_pieces(page, "never")
    page.ev(submit)
    page.ev(submit)
    page.key("Escape", "Escape", 27)
    got = page.ev("[__calls.filter(c => c[1].action === 'order').length, q('#lcForm button[type=submit]').textContent, q('#lcSending').textContent, "
                  "q('#lcSend').style.display !== 'none', q('#lcSendName').readOnly, q('#lcSendClose').disabled]")
    check("send: while the order is on its way it is sent once, says so and the window stays",
          got == [1, "Continue to payment", "Opening the payment page…", True, True, True], got)

    two_pieces(page, {"number": 1003, "kind": "order"})
    page.ev("[0, 40, 90].forEach(t => setTimeout(() => q('#lcForm button[type=submit]').click(), t)); 1")
    time.sleep(0.5)
    check("send: three quick clicks make one call", len(calls(page)) == 1, len(calls(page)))

    page.open()
    page.ev(NAME_80)
    add(page, "")
    page.ev("__reply.order = {number: 1004, kind: 'order'}; " + FORM)
    page.ev(submit)
    time.sleep(0.2)
    got = [p["design"]["t"] for p in calls(page)[0][1]["pieces"]] if calls(page) else []
    check("send: a piece without text is not sent", got == ["name"], got)
    check("send: no page errors", not page.errors(), page.errors())


PAY_WINDOW = """(() => ({title: q('#lcSendTitle').textContent, tick: !q('#lcPaying').hidden, need: q('#lcCheckOk').required, box: q('#lcCheckOk').checked,
  label: q('#lcPaying label').textContent.trim(), line: q('#lcPaying p').textContent, button: q('#lcForm button[type=submit]').textContent}))()"""
PAY_PAGE = """(() => { const t = e => e && !e.hidden ? e.textContent.replace(/\\s+/g, ' ').trim() : ''; return {title: t(q('#lpTitle')), note: t(q('#lpNote')),
  test: !q('#lpTest').hidden, pieces: q('#lpPieces').hidden ? [] : qa('#lpPieces li').map(t), sums: q('#lpSums').hidden ? [] : qa('#lpSums .lp-row').map(r => [...r.children].map(t).join(': ')),
  refund: t(q('#lpRefund')), pay: t(q('#lpPay')), payOff: q('#lpPay').disabled, again: t(q('#lpAgain')), change: q('#lpChange').hidden ? '' : q('#lpChange').getAttribute('href'),
  contact: q('#lpContact').hidden ? '' : q('#lpContact a').getAttribute('href'), calls: __calls.map(c => c[1].action)}; })()"""
PAY_URL = "https://pay.stand-in.test/c/cs_test_1"
TOKEN = "A" * 43
PAGE_CONTRAST = CONTRAST.replace("['.lc-hero', 'main', '#florida-life', '#rules', '#lcConfirm', '#lcSkip', '#lcSend']", "['main', 'footer']")
PAID_ANSWER = {"number": 1001, "fulfill": "ship", "test": False, "part": "full", "paid": True, "checking": False, "amount": "$165.00", "tax": "$10.73", "total": "$175.73"}


def due(**over):
    return dict({"number": 1003, "test": False, "cancelled": False, "checking": False, "fulfill": "install", "waiting": False,
                 "pieces": [{"type": "Boat name", "text": "Second Wind", "size": "24.15 x 4.89 in", "price": "$235"}],
                 "price": "$570.00", "shipping": None, "paid": None, "left": "$570.00", "due": {"part": "deposit", "now": "$285.00"}}, **over)


def pay_page(page, address, replies, quick=True):
    """Loads the pay page with the stand-in answering as told."""
    page.leave()
    page.br.ws.call("Page.navigate", {"url": page.base + "/llms.txt"})
    page._until("location.pathname === '/llms.txt' && document.readyState === 'complete'", "open a plain file")
    page.ev("sessionStorage.setItem('standIn', %s); sessionStorage.setItem('quick', %s); 1" % (json.dumps(json.dumps(replies)), json.dumps("1" if quick else "")))
    page.br.ws.call("Page.navigate", {"url": page.base + "/lettering-pay.html" + address})
    page._until("document.readyState === 'complete' && location.pathname === '/lettering-pay.html'", "open the pay page")
    time.sleep(0.4)


def gone_to(page, url, seconds=5):
    """Whether the browser set out for this address: it is not one that answers."""
    end = time.time() + seconds
    while time.time() < end:
        try:
            history = page.br.ws.call("Page.getNavigationHistory")
        except RuntimeError:     # the browser is between two pages: not yet
            time.sleep(0.1)
            continue
        entries = history.get("result", history)["entries"]
        if any(e.get("userTypedURL") == url or e.get("url") == url for e in entries[-3:]):
            return True
        time.sleep(0.1)
    return False


def shot(page, name, width):
    folder = sys.argv[sys.argv.index("--shots") + 1] if "--shots" in sys.argv else ""
    if not folder:
        return
    Path(folder).mkdir(parents=True, exist_ok=True)
    got = page.br.ws.call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
    data = got.get("result", got)["data"]
    (Path(folder) / ("%s_%d.png" % (name, width))).write_bytes(base64.b64decode(data))


def sec_pay(page):
    submit = "q('#lcForm button[type=submit]').click(); 1"
    ship = "press('[data-fulfill=ship]'); press('.lc-remove'); put('#lcWidth', '24'); 1"
    page.open()
    page.ev(ship)
    got = page.ev("[q('#lcCta').textContent, q('#lcCtaNote').textContent]")
    check("pay: a shipped order that is fully priced says Order and pay, with its note",
          got == ["Order and pay", "You pay on Stripe's secure page. We check your design before we cut."], got)
    page.ev(FORM.replace(TICK, ""))
    got = page.ev(PAY_WINDOW)
    check("pay: the window asks for one tick, says the refund rule and goes on to payment",
          got == {"title": "Order and pay", "tick": True, "need": True, "box": False, "label": "I checked the spelling and the sizes. This is made just for me.",
                  "line": "Full refund until we cut your vinyl. After that, no refunds unless the mistake is ours.", "button": "Continue to payment"}, got)
    page.ev(submit)
    time.sleep(0.3)
    check("pay: without the tick nothing is sent", len(calls(page)) == 0 and page.ev("__sent.length") == 0, calls(page))

    for label, answer, more in (("an order that cannot be paid online yet", {"number": 1004, "kind": "order"}, NOTHING_YET),
                                ("an order that is paid already", {"number": 1004, "kind": "order", "paid": True}, "")):
        page.open()
        page.ev(ship)
        page.ev("__reply.order = %s; %s" % (json.dumps(answer), FORM))
        page.ev(submit)
        time.sleep(0.4)
        got = [page.ev(WINDOW)["done"], page.ev("[location.pathname, __sent.length]")]
        check("pay: %s is thanked in the window%s" % (label, ", with nothing to pay yet" if more else ""),
              got == ["We have your order, number L-1004. A confirmation is on its way to pat@example.test." + more, ["/lettering.html", 0]], got)
    page.open()
    page.ev(ship)
    page.ev(FORM)

    page.ev("__reply.order = {number: 1005, kind: 'order', pay: %s}; %s" % (json.dumps(PAY_URL), TICK + submit))
    check("pay: the answer's payment page is opened", gone_to(page, PAY_URL), PAY_URL)
    time.sleep(0.5)
    page.br.ws.call("Page.navigate", {"url": page.base + "/llms.txt"})
    page._until("location.pathname === '/llms.txt' && document.readyState === 'complete'", "open a plain file")
    kept = json.loads(page.ev(STORED) or "null") or {}
    check("pay: the order stays in the browser, with its number, until it is paid", kept.get("attempt", {}).get("number") == 1005, kept)

    page.open(keep=True)
    page.ev("__reply.order = {number: 1005, kind: 'order', pay: null, token: %s}; %s" % (json.dumps(TOKEN), FORM))
    page.ev(submit)
    page._until("location.pathname === '/lettering-pay.html'", "go on to the pay page")
    check("pay: without a payment page it goes to the pay page with the token after the #", page.ev("location.hash") == "#t=" + TOKEN, page.ev("location.href"))

    for label, steps, button in (("installed", "press('[data-fulfill=install]'); put('#lcZip', '32127'); 1", "Book install"),
                                 ("shipped and quoted", "press('[data-fulfill=ship]'); put('#lcHeight', '27'); 1", "Get a shipping quote")):
        page.open()
        page.ev(steps)
        page.ev("__reply.order = {number: 1006, kind: 'request'}; " + FORM)
        seen = page.ev(PAY_WINDOW)
        note = page.ev("[q('#lcCta').textContent, q('#lcCtaNote').textContent]")
        page.ev(submit)
        time.sleep(0.3)
        body = calls(page)[0][1] if calls(page) else {}
        check("pay: %s keeps its button, note and window, and sends no tick" % label,
              note == [button, "No payment now. We confirm the design and the price with you first."] and not seen["tick"] and not seen["need"]
              and seen["title"] == "Send your design" and seen["button"] == "Send my design" and bool(body) and "checked" not in body, [note, seen, body.get("checked")])
    page.open()
    got = page.ev("q('[data-fulfill=install] .lc-choice-tag').textContent")
    check("pay: the install choice says half down on jobs over $500", got == "HALF DOWN ON JOBS OVER $500", got)

    # the pay page
    pay_page(page, "#t=" + TOKEN, {"pay_info": due()})
    got = page.ev("(() => { const r = q('main .mp-card').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.left), Math.round(document.documentElement.clientWidth - r.right)]; })()")
    check("pay page: at 1280 px the card is about 34rem wide and centered", 480 <= got[0] <= 560 and abs(got[1] - got[2]) <= 1, got)
    got = page.ev(PAY_PAGE)
    check("pay page: half down shows the order, the price, what is due, the refund line and the button",
          got["title"] == "Order L-1003" and got["pieces"] == ["Boat name: Second Wind, 24.15 x 4.89 in"] and got["sums"] == ["Price: $570.00", "Half down: $285.00 plus sales tax"]
          and got["pay"] == "Pay $285.00 plus tax" and got["refund"].startswith("Full refund until we cut your vinyl.") and not got["change"] and not got["test"]
          and got["calls"] == ["pay_info"], got)
    page.ev("__reply.pay = {refuse: 409, error: 'This order was cancelled.'}; press('#lpPay'); 1")
    time.sleep(0.5)
    got = page.ev(PAY_PAGE)
    check("pay page: a refused payment says why, and the button can be pressed again",
          got["note"] == "This order was cancelled." and got["pay"] == "Pay $285.00 plus tax" and not got["payOff"], got)
    page.ev("__reply.pay = {pay: %s}; press('#lpPay'); 1" % json.dumps(PAY_URL))
    check("pay page: Pay opens the payment page", gone_to(page, PAY_URL), PAY_URL)

    pay_page(page, "#t=" + TOKEN, {"pay_info": due(number=1001, test=True, fulfill="ship", waiting=True, price="$150.00", shipping="$15.00", left="$165.00",
                                                   due={"part": "full", "now": "$165.00"})})
    got = page.ev(PAY_PAGE)
    check("pay page: an unpaid shipped order can be changed, and a test says so",
          got["sums"] == ["Price: $150.00", "Shipping and handling: $15.00", "Due now: $165.00 plus sales tax"] and got["change"] == "lettering.html" and got["test"], got)

    for label, data, note in (("paid", due(paid="$570.00", left="$0.00", due=None), "This order is paid. Thank you."),
                              ("half paid", due(paid="$285.00", left="$285.00", due=None), "Nothing is due right now. The rest is due when it's installed."),
                              ("price changed", due(due=None), "Nothing is due right now. We will email you when it is."),
                              ("being checked", due(checking=True, due=None), "Your payment is still being checked. You don't need to pay again. We will email you.")):
        pay_page(page, "#t=" + TOKEN, {"pay_info": data})
        got = page.ev(PAY_PAGE)
        check("pay page: %s says so and has no pay button" % label, got["note"] == note and not got["pay"], got)
    pay_page(page, "#t=" + TOKEN, {"pay_info": due(cancelled=True, due=None)})
    got = page.ev(PAY_PAGE)
    check("pay page: a cancelled order says so, with the way to write to us",
          got["note"] == "This order was cancelled. Questions? Email us." and got["contact"] == "/contact.html" and not got["pay"] and not got["pieces"], got)

    for label, address, replies, note in (
            ("an unknown link", "#t=" + TOKEN, {"pay_info": {"refuse": 404}}, "This payment link is not one of ours."),
            ("no token at all", "", {}, "This payment link is not one of ours."),
            ("no answer", "#t=" + TOKEN, {"pay_info": "throw"}, "We could not load your order. Check your connection and try again."),
            ("an unknown payment", "?paid=cs_test_none", {"paid": {"refuse": 404}}, "We could not find that payment."),
            ("no answer about a payment", "?paid=cs_test_1", {"paid": "throw"}, "We could not check your payment right now. You don't need to pay again.")):
        pay_page(page, address, replies)
        time.sleep(1.0)
        got = page.ev(PAY_PAGE)
        check("pay page: %s is said plainly, with Try again" % label, got["note"] == note and got["again"] == "Try again" and not got["pay"], got)

    pay_page(page, "?paid=cs_test_1", {"paid": [{"paid": False, "checking": False}, PAID_ANSWER]})
    time.sleep(0.8)
    got = page.ev(PAY_PAGE)
    check("pay page: back from Stripe it looks until paid, then says what was paid and what happens next",
          got["title"] == "Paid. Thank you." and got["sums"] == ["Order: L-1001", "Amount: $165.00", "Sales tax: $10.73", "Total paid: $175.73"]
          and got["note"].startswith("We check your design before we cut.") and got["calls"] == ["paid", "paid"] and not got["pay"], got)
    pay_page(page, "?paid=cs_test_1", {"paid": {"paid": False, "checking": False}})
    time.sleep(1.5)
    got = page.ev(PAY_PAGE)
    check("pay page: not paid after six looks, it says it is still being checked and never asks to pay again",
          got["note"] == "Your payment is still being checked. You don't need to pay again. We will email you." and got["calls"] == ["paid"] * 6 and not got["pay"], got)

    # the order kept in the browser goes once it is paid
    page.br.ws.call("Page.navigate", {"url": page.base + "/llms.txt"})
    page._until("location.pathname === '/llms.txt' && document.readyState === 'complete'", "open a plain file")
    for number, stays in ((1001, False), (1002, True)):
        page.br.ws.call("Page.navigate", {"url": page.base + "/llms.txt"})
        page._until("location.pathname === '/llms.txt' && document.readyState === 'complete'", "open a plain file")
        page.ev("localStorage.setItem('chemcalc-lettering-order', JSON.stringify({v: 1, at: 0, pieces: [], attempt: {id: 'x', sig: 'y', number: %d}})); 1" % number)
        pay_page(page, "?paid=cs_test_1", {"paid": PAID_ANSWER})
        check("pay page: a paid order L-1001 %s the order L-%d kept in the browser" % ("leaves" if stays else "clears", number), (page.ev(STORED) is not None) == stays)

    head = page.ev("[q('meta[name=robots]').content, q('meta[name=referrer]').content, qa('script[src]').map(s => s.getAttribute('src')), !!q('#chemcalc-chatbot'), typeof gtag, typeof fbq]")
    check("pay page: not indexed, sends no referrer, and loads no analytics, pixel, ads or chat",
          head == ["noindex, nofollow", "no-referrer", ["/vendor/supabase-js/supabase.js", "/supabase-client.js", "lettering-pay.js"], False, "undefined", "undefined"], head)
    check("pay page: it is not in the sitemap", "lettering-pay" not in (SITE / "sitemap.xml").read_text(encoding="utf-8"))

    try:
        # pictures for a report are also taken at 390 px
        for width, height, phone in [(1280, 900, False), (375, 740, True)] + ([(390, 844, True)] if "--shots" in sys.argv else []):
            page.size(width, height, phone)
            for name, address, replies in (("due", "#t=" + TOKEN, {"pay_info": due(number=1001, fulfill="ship", waiting=True, price="$150.00", shipping="$15.00", left="$165.00", due={"part": "full", "now": "$165.00"})}),
                                           ("half_down", "#t=" + TOKEN, {"pay_info": due()}), ("paid", "?paid=cs_test_1", {"paid": PAID_ANSWER})):
                pay_page(page, address, replies)
                got = page.ev("[document.documentElement.scrollWidth, innerWidth, ['#lpPay', '#lpChange'].map(s => q(s)).filter(e => !e.hidden).map(e => Math.round(e.getBoundingClientRect().height))]")
                found = page.ev(PAGE_CONTRAST)
                check("pay page: %s at %d px fits the width, its buttons are big enough and its text reads" % (name, width),
                      got[0] <= got[1] and all(h >= 44 for h in got[2]) and not found["low"], [got, found["low"][:4]])
                if width != 375:
                    shot(page, "pay_" + name, width)
            for label, steps in (("shipped", ship), ("installed", "press('[data-fulfill=install]'); put('#lcZip', '32127'); 1"), ("quoted", "press('[data-type=other]'); 1")):
                page.open()
                page.ev(steps)
                page.ev("press('#lcCta'); 1")
                time.sleep(0.4)
                got = page.ev("[document.documentElement.scrollWidth, innerWidth, q('#lcSend').style.display !== 'none']")
                found = page.ev(CONTRAST)
                check("pay: the %s order's window at %d px fits and reads" % (label, width), got[0] <= got[1] and got[2] and not found["low"], [got, found["low"][:4]])
                if label == "shipped":
                    page.ev("put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); " + TICK + "q('#lcForm button[type=submit]').scrollIntoView({block: 'end'}); document.activeElement.blur(); 1")
                    time.sleep(0.3)
                    if width != 375:
                        shot(page, "send_window", width)
    finally:
        page.size(1280, 900)
    check("pay: no page errors", not page.errors(), page.errors())
    page.br.ws.call("Page.navigate", {"url": page.base + "/llms.txt"})
    page._until("location.pathname === '/llms.txt' && document.readyState === 'complete'", "open a plain file")
    page.ev("sessionStorage.clear(); 1")


SKIP = r"""(() => q('#lcSkip').style.display === 'none' ? null : ({title: q('#lcSkipTitle').textContent, list: qa('#lcSkipList li').map(l => l.textContent),
  text: q('#lcSkipText').textContent.replace(/\s+/g, ' ').trim(), box: q('#lcSkipOk').checked, need: q('#lcSkipOk').required,
  label: q('#lcSkipOk').labels[0].textContent.trim(), buttons: [q('#lcSkipBack').textContent, q('#lcSkipGo').textContent, q('#lcSkipGo').disabled],
  focus: document.activeElement.id}))()"""
SENDING = "q('#lcSend').style.display !== 'none'"


def sec_skip(page):
    page.open()
    page.ev("press('.lc-remove'); put('#lcWidth', '24'); put('#lcZip', '32127'); press('#lcMeasureSkip'); 1")
    got = page.ev(SHOWN + "('#lcZipBlock .lc-body')")
    check("skip: the step no longer speaks of the visit", got == STEP[STEP.index("Install extras"):], got)
    height = page.ev("q('#lcHeight').value")
    page.ev("q('#lcCta').focus(); 1")
    page.key("Enter", "Enter", 13)
    asked = page.ev(SKIP)
    check("skip: the send button first asks, with the final size of the piece",
          bool(asked) and asked["title"] == "Skip measuring? One quick check"
          and asked["list"] == ["Second Wind: 24 in wide x %s in tall" % height] and not page.ev(SENDING), [asked, height])
    check("skip: the confirmation says what it means",
          bool(asked) and asked["text"].startswith("Happy to skip the visit. That means we make your lettering at the size you picked, and we don't check it against your boat first:")
          and asked["text"].endswith("Please measure the spot one more time. Watch for curves, rub rails, lights, vents and old lettering. "
                                     "If we make it the wrong size, we fix it. If we make it at this size and it doesn't fit your boat, we are not responsible, "
                                     "and making it again is a new order at full price."), asked and asked["text"])
    check("skip: a tick box is required, its button is off, and the focus is on going back",
          bool(asked) and [asked["need"], asked["box"], asked["label"], asked["focus"]] == [True, False, "I measured my boat, and these sizes are right.", "lcSkipBack"]
          and asked["buttons"] == ["Measure my boat instead", "Skip measuring", True], asked)
    page.ev("press('#lcSkipGo'); 1")
    check("skip: with the box not ticked nothing happens", page.ev(SKIP) is not None and not page.ev(SENDING))
    page.key("Escape", "Escape", 27)
    check("skip: Escape closes it and hands the focus back", page.ev(SKIP) is None and page.ev("document.activeElement.id") == "lcCta")
    page.ev("press('#lcCta'); press('#lcSkipBack'); 1")
    check("skip: Measure my boat instead goes back with the first choice picked",
          page.ev(SKIP) is None and not page.ev(SENDING) and page.ev("q('#lcMeasureVisit').checked") and "measuring visit" in page.ev(LINE))
    page.ev("press('#lcMeasureSkip'); press('#lcCta'); press('#lcSkipOk'); 1")
    check("skip: ticking the box turns the button on", page.ev(SKIP)["buttons"][2] is False, page.ev(SKIP))
    page.ev("press('#lcSkipGo'); 1")
    check("skip: then the send window opens", page.ev(SKIP) is None and page.ev(SENDING))
    page.ev("put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); put('#lcSendPhone', '321-555-0100'); "
            "press('#lcForm button[type=submit]'); 1")
    time.sleep(0.2)
    body = calls(page)[-1][1] if calls(page) else {}
    form = dict(page.sent() or [])
    check("skip: the order says the visit is skipped and which sizes were confirmed",
          body.get("skipMeasure") is True and body.get("confirmed") == [p["size"] for p in body.get("pieces", [])] and len(body.get("confirmed", [])) == 1
          and form.get("measuring") == "Skipped. Customer confirmed the sizes." and form.get("driving") == "$25", [body.get("confirmed"), form.get("measuring")])
    page.ev("press('#lcSendClose'); press('#lcCta'); 1")
    check("skip: with nothing changed it is not asked again", page.ev(SKIP) is None and page.ev(SENDING))
    page.ev("press('#lcSendClose'); put('#lcWidth', '30'); press('#lcCta'); 1")
    asked = page.ev(SKIP)
    check("skip: a size changed after confirming brings the confirmation back",
          bool(asked) and asked["list"][0].startswith("Second Wind: 30 in wide") and not asked["box"] and not page.ev(SENDING), asked)
    page.ev("press('#lcSkipBack'); press('#lcMeasureSkip'); put('#lcWidth', '60'); 1")
    got = page.ev(LINE)
    check("skip: an installed name over 4 ft is quoted after we see the design",
          got.startswith("Installed names over 4 ft are quoted after we see your design."), got)
    check("skip: no page errors", not page.errors(), page.errors())


MARKS = ("[qa('#lcPalette .lc-swatch').filter(b => b.textContent === '\\u25CF').map(b => b.getAttribute('aria-label') || b.title), "
         "q('#lcOrderNote').hidden ? '' : q('#lcOrderNote').textContent]")


def sec_stock(page):
    def marks(reply):
        took = page.br.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": "__reply.stock = %s;" % json.dumps(reply)})
        try:
            page.open()
            page.ev("press('.lc-remove'); 1")     # one color: the letters offer every solid color
            return page.ev(MARKS), page.ev("__calls.filter(c => c[1].action === 'stock').map(c => c[0])")
        finally:
            page.br.ws.call("Page.removeScriptToEvaluateOnNewDocument", {"identifier": took["identifier"]})

    built, asked = marks("fail")
    check("stock: the page asks lettering-order for the colors in stock", asked == ["lettering-order"], asked)
    check("stock: without an answer the built-in list marks the colors",
          built[0] == ["Powder Blue, in stock"] and "Navy" in built[1] and "Adds about 2 weeks" in built[1], built)
    none, _ = marks({"rolls": False, "in_stock": []})
    check("stock: before the first roll the built-in list marks the colors", none == built, [none, built])
    shop, _ = marks({"rolls": True, "in_stock": [{"film": 220, "color": "White"}]})
    check("stock: with rolls listed, the shop's list marks the colors, and the others add about 2 weeks",
          shop[0] == ["White, in stock"] and "Navy" in shop[1] and "Adds about 2 weeks" in shop[1], shop)
    check("stock: no page errors", not page.errors(), page.errors())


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


SEND = "#lcForm button[type=submit]"
FILLED = ("press('#lcCta'); put('#lcSendName', 'Pat Sample'); put('#lcSendEmail', 'pat@example.test'); "
          "put('#lcSendPhone', '321-555-0100'); put('#lcSendZip', '32780'); " + TICK + "1")
CLICK = TICK + "q('%s').click(); 1" % SEND
# When the send button is clicked, in milliseconds from the first click.
CLICKS = ([0], [0, 80], [0, 200], [0, 400], [0, 150, 300])


def live(page, clicks, address="/form-stand-in"):
    """Clicks the send button for real with the form pointed at this server; returns how many posts arrived."""
    Stand.posts.clear()
    page.ev("q('#lcForm').action = %s; window.__live = true; 1" % json.dumps(address))
    action = page.ev("q('#lcForm').action")
    if not (action.startswith(page.base) or action == PROBE_ADDRESS):
        raise RuntimeError("the form does not point at the check's own server")
    page.ev("%s.forEach(t => setTimeout(() => q('%s').click(), t)); 1" % (json.dumps(clicks), SEND))
    time.sleep(max(clicks) / 1000 + SLOW + 0.8)
    return len(Stand.posts)


def sec_once(page):
    page.open()
    page.ev(FILLED)
    live(page, [0], PROBE_ADDRESS)
    check("once: a post to another host name is held on this computer, by the setting that holds formspree.io", Stand.posts == [PROBE_ADDRESS], Stand.posts)
    for clicks in CLICKS:
        page.open()
        page.ev(FILLED)
        got = live(page, clicks)
        check("once: clicks at %s ms send one request" % ", ".join(map(str, clicks)), got == 1, "%d requests" % got)

    page.open()
    page.ev(FILLED)
    Stand.posts.clear()
    # both clicks are timed inside the page: the browser holds the check's own commands while the answer is awaited
    page.ev("q('#lcForm').action = '/form-stand-in'; window.__live = true; setTimeout(() => q('%s').click(), 0); "
            "setTimeout(() => { press('#lcSendClose'); press('#lcCta'); q('%s').click(); }, 200); 1" % (SEND, SEND))
    time.sleep(SLOW + 1.0)
    check("once: after the window is opened again the button sends", len(Stand.posts) == 2, "%d requests" % len(Stand.posts))

    Stand.no_store = False
    try:
        page.open()
        page.ev(FILLED)
        first = live(page, [0])
        page._until("document.title === 'Sent'", "show the answer")
        page.ev("history.back(); 1")
        page._until("document.readyState === 'complete' && !!window.lcForm", "come back")
        time.sleep(0.6)
        kept = page.ev("window.__persisted === true")
        page.ev(FILLED)
        second = live(page, [0])
        check("once: after Back the button sends", first == 1 and second == 1, [first, second])
        print("      the browser %s that page in memory" % ("kept" if kept else "did not keep"))
    finally:
        Stand.no_store = True

    page.open()
    page.ev(FILLED)
    page.ev(CLICK)      # under way, and stopped by this check
    page.ev("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})); 1")
    page.ev(FILLED)
    page.ev(CLICK)
    check("once: a page brought back from memory sends again at once", page.ev("__sent.length") == 2, page.ev("__sent.length"))

    page.open()
    page.ev(FILLED)
    page.ev(CLICK)      # this check stops the send in the page, so it never leaves
    page.ev(CLICK)
    held = [page.ev("__sent.length")]
    time.sleep(6.8)
    page.ev(CLICK)
    held.append(page.ev("__sent.length"))
    time.sleep(1.6)
    free = page.ev("!q('#lcSendMessage').disabled")
    page.ev(CLICK)
    held.append(page.ev("__sent.length"))
    check("once: a send that never left holds the button for 8 seconds, then the left-out boxes and the button work", held == [1, 1, 2] and free, [held, free])

    page.open()
    page.ev(FILLED)
    page.ev("put('#lcSendName', ''); %s; put('#lcSendName', 'Pat Sample'); %s" % (CLICK[:-3], CLICK))
    check("once: an attempt the browser refused does not use up the send", page.ev("__sent.length") == 1, page.ev("__sent.length"))
    check("once: no page errors", not page.errors(), page.errors())


def sec_blank(page):
    state = "[__sent.length, q('%s').validationMessage]"
    page.open()
    page.ev(FILLED)
    for box, good, message in (("#lcSendName", "Pat Sample", "Enter your name"), ("#lcSendPhone", "321-555-0100", "Enter a phone number")):
        page.ev("put('%s', '   '); %s" % (box, CLICK))
        got = page.ev(state % box)
        check("blank: only spaces in %s stops the send and says '%s'" % (box, message), got == [0, message], got)
        page.ev("put('%s', '%s'); 1" % (box, good))
        check("blank: a real answer in %s clears the message" % box, page.ev("q('%s').validity.valid" % box))
    page.ev("put('#lcSendEmail', '   '); %s" % CLICK)
    check("blank: only spaces in the email box stops the send", page.ev("__sent.length") == 0)
    page.ev("put('#lcSendEmail', 'pat@example.test'); q('#lcSendPhone').value = '   '; %s" % CLICK)
    check("blank: spaces set without typing stop the send too", page.ev("__sent.length") == 0)

    page.open()
    page.ev("press('[data-fulfill=ship]'); " + FILLED)
    page.ev("put('#lcSendPhone', '   '); put('#lcSendZip', ''); %s" % CLICK)
    got = page.sent()
    check("blank: a shipped order accepts spaces in the optional phone box and sends no phone", bool(got) and "phone" not in dict(got), got)

    page.open()
    page.ev(FILLED)
    page.ev("put('#lcSendPhone', '   '); %s" % CLICK)
    page.ev("press('#lcSendClose'); press('[data-fulfill=ship]'); press('#lcCta'); %s" % CLICK)
    got = page.sent()
    check("blank: a box refused on an install does not block once the order ships", bool(got) and "phone" not in dict(got), got)
    check("blank: no page errors", not page.errors(), page.errors())


def sec_say(page):
    page.open()
    time.sleep(1.6)
    node = page.ev("(() => { const e = q('#lcSay'); if (!e) return null; const r = e.getBoundingClientRect(); return [e.getAttribute('role'), e.className, r.width, r.height, e.textContent]; })()")
    check("say: a hidden status line, empty as the page loads", bool(node) and node[0] == "status" and "sr-only" in node[1] and node[2] <= 1 and node[3] <= 1 and node[4] == "", node)
    page.ev("window.__said = []; window.__t = 0; new MutationObserver(() => __said.push([Math.round(performance.now() - __t), q('#lcSay').textContent]))"
            ".observe(q('#lcSay'), {childList: true, characterData: true, subtree: true}); "
            "[26, 28, 29, 30].forEach((w, n) => setTimeout(() => { put('#lcWidth', String(w)); window.__t = performance.now(); }, n * 250)); 1")
    time.sleep(2.8)
    said = page.ev("__said")
    want = "Size %s inches wide, %s inches tall. Price %s." % tuple(page.ev("[q('#lcWidth').value, q('#lcHeight').value, q('#lcPriceBig').textContent]"))
    check("say: four quick changes are spoken once, about a second after the last, with the size and price",
          len(said) == 1 and said[0][1] == want and 900 <= said[0][0] <= 1700, [said, want])
    page.ev("window.__t = performance.now(); press('[data-fulfill=ship]'); 1")
    time.sleep(1.6)
    said = page.ev("__said")
    check("say: a change of price alone is spoken", len(said) == 2 and page.ev("q('#lcPriceBig').textContent") in said[1][1], said)
    check("say: no page errors", not page.errors(), page.errors())


def sec_words(page):
    held = " is not available when a design has more than one color. Pick another color, or switch to printed."
    for label, design, want in (
            ("a numbered outline", {"v": 1, "m": "cast", "c": "#1B2A4A", "o": [["medium", "#C9A227"], ["thin", "#1D4AA8"]]}, "Royal Blue on outline 2" + held),
            ("the shadow", {"v": 1, "m": "cast", "c": "#1B2A4A", "o": [], "sh": [1, "hard", "br", "mid", "medium", "#1D4AA8"]}, "Royal Blue on the shadow" + held)):
        page.open(encode(design))
        got = page.ev(ORDER)["panel"][1]
        check("words: a color not offered on %s is named as such" % label, got == want, got)
    page.open()
    page.ev("put('#lcTextMulti', 'Sea\\u202E'); 1")
    got = page.ev("snap().missing")
    check("words: a character with no shape is named without 'the'", got == "Anton has no character U+202E. Use another character or pick another font.", got)
    page.open()
    for steps, want in (("1", "2 CUT LAYERS, EACH CUT, WEEDED AND APPLIED"), ("press('.lc-remove')", "1 CUT LAYER, WEEDED AND APPLIED"),
                        ("press('[data-fulfill=ship]')", "1 CUT LAYER, WEEDED AND MASKED"), ("press('#lcAddOutline')", "2 CUT LAYERS, EACH CUT, WEEDED AND MASKED")):
        page.ev(steps + "; 1")
        got = page.ev("q('#lcPiecesTitle').textContent")
        check("words: the count of cut layers reads %s" % want, got == want, got)
    check("words: no page errors", not page.errors(), page.errors())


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
  const keep = {preview: ['#lcStage', '#lcMiniStage'].map(rect), order: orders.concat('#lcAdd', '#lcMiniAdd', '#lcForm button[type=submit]').map(rect),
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


LLMS = ("- [Lettering Creator](https://chemcalc.co/lettering.html): Design boat names, hailing ports, registration numbers and other vinyl "
        "lettering online, with true sizes, legal minimum letter heights built in, prices for boat lettering shipped or installed, and "
        "custom quotes for windows and stickers.")
COOKIE = "<li><strong>Lettering Creator:</strong> your design and your order are saved in your browser so they are there when you come back.</li>"
LINKS = {"services.html": 2, "sitemap.xml": 1, "llms.txt": 1, "lettering-pay.html": 1}   # times each names the page, besides the menu's link
SEARCH = ("Vinyl lettering for boats and windows: boat names, hailing ports, registration numbers, window lettering and stickers. "
          "Design it online, then have it shipped or installed.")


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
    check("page: the button's four labels", labels == ["Order and pay", "Get a shipping quote", "Book install", "Ask for a quote"], labels)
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
        if text.count("lettering.html") != (1 if menu else 0) + LINKS.get(p.name, 0):
            wrong.append([p.name, text.count("lettering.html"), menu])
    check("page: the menu links to it once, the services page names it twice more (card and search data), sitemap.xml and llms.txt once, "
          "and nothing else does", not wrong, wrong)
    services = (SITE / "services.html").read_text(encoding="utf-8")
    check("page: the lettering entry in the services page's search data has the approved description and the page's address",
          bool(re.search(r'"name": "Custom Vinyl Lettering",\s*"description": "%s",\s*"url": "%s",' % (re.escape(SEARCH), re.escape(ADDRESS)), services)))
    sitemap = (SITE / "sitemap.xml").read_text(encoding="utf-8")
    check("page: sitemap.xml lists it after the Training page, monthly, priority 0.8",
          bool(re.search(r"/training\.html</loc>(?:(?!</url>).)*</url>\s*<url>\s*<loc>%s</loc>\s*<lastmod>\d{4}-\d\d-\d\d</lastmod>\s*"
                         r"<changefreq>monthly</changefreq>\s*<priority>0\.8</priority>" % re.escape(ADDRESS), sitemap, re.S)))
    lines = (SITE / "llms.txt").read_text(encoding="utf-8").split("\n")
    after = [i for i, line in enumerate(lines) if line.startswith("- [Training & Tele-Guiding]")]
    check("page: llms.txt lists it right after the Training line", len(after) == 1 and lines[after[0] + 1] == LLMS, lines[after[0] + 1] if after else after)
    cookie = (SITE / "cookie.html").read_text(encoding="utf-8")
    check("page: the cookie policy's last item for any visitor is the saved design, with its new date",
          COOKIE + "\n        </ul>\n        <h3>Set only if you create an account</h3>" in cookie and "Effective date: December 27, 2026" in cookie)
    check("page: the height and width boxes use the monospaced font",
          page.ev("['#lcHeight', '#lcWidth'].every(s => /mono/i.test(getComputedStyle(q(s)).fontFamily))"))
    also = [p.name for p in sorted(SITE.glob("*.html")) + sorted(SITE.glob("*.js")) + sorted(SITE.glob("*.css"))
            if p.name not in ("lettering.html", "lettering.js") and re.search(r"lettering-fonts|lettering\.js", p.read_text(encoding="utf-8", errors="replace"))]
    check("page: no other page, script or style loads the lettering fonts or script", not also, also)
    check("page: no page errors", not page.errors(), page.errors())


# The lettering card of the services page beside the other cards of its row.
CARD = r"""(() => {
  const card = [...document.querySelectorAll('.mp-card')].find(c => c.querySelector('h3') && c.querySelector('h3').textContent === 'Custom Vinyl Lettering');
  const cards = [...card.parentElement.children].filter(c => c.querySelector('.mp-btn'));
  const at = c => { const b = c.querySelector('.mp-btn').getBoundingClientRect(), k = c.getBoundingClientRect();
    return {row: Math.round(k.top + scrollY), inset: Math.round(b.left - k.left), under: Math.round(k.bottom - b.bottom), inside: b.right <= k.right + 0.5}; };
  const light = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const [r, g, b] = c.match(/[\d.]+/g).map(Number); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const a = card.querySelector('.mp-card-text a'), button = card.querySelector('.mp-btn');
  const x = a && light(getComputedStyle(a).color), y = light(getComputedStyle(card).backgroundColor);
  return {cards: cards.map(at), link: a && [a.textContent, a.getAttribute('href'), a.className], button: [button.textContent, button.getAttribute('href')],
    ratio: a ? (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) : 0, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth};
})()"""


def sec_services(page):
    try:
        for width in (390, 768, 1024, 1440):
            page.size(width, 900, width < 500)
            page.leave()
            page.br.ws.call("Page.navigate", {"url": page.base + "/services.html"})
            page._until("document.readyState === 'complete' && !!document.querySelector('.mp-card')", "become ready")
            time.sleep(0.6)
            got = page.ev(CARD)
            label = "services %d px" % width
            check("%s: the button reads Design Your Lettering and opens the page; the link asks us by message" % label,
                  got["button"] == ["Design Your Lettering", "/lettering.html"]
                  and got["link"] == ["Send us a message", "contact.html?subject=Inquiry%20about%20Vinyl%20Lettering&source=services-vinyl", "mp-inline-link"],
                  [got["button"], got["link"]])
            cards = got["cards"]
            even = all(len({c[k] for c in cards}) == 1 for k in ("inset", "under")) and all(c["inside"] for c in cards)
            check("%s: the card's button lines up with its neighbors" % label, len(cards) >= 4 and even, cards)
            check("%s: the link has 4.5:1 contrast or better, and nothing scrolls sideways" % label, got["ratio"] >= 4.5 and got["wide"] <= 0, [got["ratio"], got["wide"]])
    finally:
        page.size(1280, 900)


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


SECTIONS = {"sizes": sec_sizes, "spacing": sec_spacing, "sent": sec_sent, "once": sec_once, "blank": sec_blank, "say": sec_say,
            "words": sec_words, "services": sec_services, "links": sec_links, "old": sec_old, "driving": sec_driving,
            "order": sec_order, "send": sec_send, "pay": sec_pay, "skip": sec_skip, "stock": sec_stock,
            "films": sec_films, "blocked": sec_blocked, "hostile": sec_hostile, "fonts": sec_fonts,
            "question": sec_question, "layout": sec_layout, "page": sec_page, "access": sec_access}


def main():
    wanted = list(SECTIONS)
    if "--only" in sys.argv:
        wanted = sys.argv[sys.argv.index("--only") + 1].split(",")
        unknown = [n for n in wanted if n not in SECTIONS]
        if unknown:
            raise SystemExit("unknown section: " + ", ".join(unknown))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Stand)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    hold(server.server_address[1])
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
