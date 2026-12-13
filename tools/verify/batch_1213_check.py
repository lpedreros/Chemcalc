"""The 2026-12-13 batch, on the real pages in headless Chrome/Edge (Supabase and analytics hosts blocked).

    python tools/verify/batch_1213_check.py                all sections
    python tools/verify/batch_1213_check.py --only R1,BACK  some of them

R1     Awlgrip Topcoat roll/brush shows the maker's reducer blends: screen, email (captured, never sent, within the
       server's size limit), print (one page); spray and 545 are unchanged.
R2     The cloth calculator takes its starting units from the page: a page that opens in Celsius is read as Celsius.
BACK   After Back, every calculator comes up fresh, so the unit buttons and the math agree.
DATES  Every sitemap lastmod is the date of the last commit that changed that page.

Libraries (hosted copies, blocked hosts, the estimator without SortableJS) are outside_host_check.py and vendor_check.py;
text contrast is contrast_check.py. CHEMCALC_SITE points it at another tree, to show a check fails. DevTools port 9377.
"""
import base64, http.server, json, re, subprocess, sys, threading, time, xml.etree.ElementTree as ET

import batch_1212_check as b
import save_in_place_check as sip
from common import REPO, SITE

sip.PORT = 9377
CALCS = ("mekpcalc", "awlgrip", "alexseal", "epifanespoly", "clothcalc")
NOTE = ("Brushing reducer blends (Awlgrip data sheet): 59–73°F (15–23°C): 3 parts T0002 or T0001 with 7 parts T0163. "
        "73–86°F (23–30°C): 3 parts T0003 with 7 parts T0167, or 2.5 parts T0005 with 7.5 parts T0163. "
        "Above 86°F (30°C): 2.5 parts T0005 with 7.5 parts T0168. Below 59°F (15°C) the sheet gives no blend.")
BLEND_LABEL = "Reducer (brushing blend by temperature)"


class CelsiusSite(sip.Site):
    """The site as it is, except that /clothcalc.html?celsius is served with Metric and Celsius pressed and 20 typed."""
    def do_GET(self):
        if self.path != "/clothcalc.html?celsius":
            return super().do_GET()
        html = (SITE / "clothcalc.html").read_text(encoding="utf-8")
        for unit, on in (('data-tempunit="celsius"', "true"), ('data-tempunit="fahrenheit"', "false"), ('data-system="metric"', "true"), ('data-system="imperial"', "false")):
            html, n = re.subn(r'(%s[^>]*aria-pressed=")[a-z]+"' % unit, r'\g<1>%s"' % on, html)
            assert n == 1, unit
        html, n = re.subn(r'(id="temperature"[^>]*value=")68"', r'\g<1>20"', html)
        assert n == 1
        body = html.encode("utf-8")
        self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)


AWL = """(() => { const t = id => { const e = document.getElementById(id); return e ? e.textContent.trim() : null; };
  const vis = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
  return { red: t('resultReducer'), label: t('resultReducerLabel'), note: vis('resultReducerNoteBox') ? t('resultReducerNote') : null, email: t('awlgripEmailReducer'),
    emailNote: (document.getElementById('awlgripEmailReducerNote') || { style: {} }).style.display === 'block' ? t('awlgripEmailReducerNote') : null, print: t('printLetterhead') }; })()"""


def r1(br, p, base):
    def drive(paint, method, val="1"):
        p.setv("paintType", paint, ("change",))
        p.ev("(() => { document.querySelector('button.mp-unit-btn[data-appmethod=\"%s\"]').click(); return 1; })()" % method)
        p.setv("unitType", "gallons", ("change",)); p.setv("inputValue", val); time.sleep(0.3)
        return p.ev(AWL)
    p.go("/awlgrip.html")
    out = {(paint, m): drive(paint, m) for paint in ("awlgrip", "545primer") for m in ("spray", "roll")}
    r = out["awlgrip", "roll"]; s = out["awlgrip", "spray"]; x = out["545primer", "roll"]
    b.check("R1 Topcoat roll/brush: the blend label and the exact note on screen", r["label"] == BLEND_LABEL and r["note"] == NOTE, (r["label"], r["note"]))
    b.check("R1 ...and in the email copy", r["email"] == "%s: %s" % (BLEND_LABEL, r["red"]) and r["emailNote"] == NOTE, (r["email"], r["emailNote"]))
    b.check("R1 ...and on the print sheet", BLEND_LABEL in (r["print"] or "") and NOTE in (r["print"] or ""), (r["print"] or "")[-200:])
    b.check("R1 Topcoat spray and 545 roll keep their own reducer labels, with no note anywhere",
            s["label"] == "Reducer (T0001/T0002/T0003/T0005)" and x["label"] == "Reducer (T0031)" and all(v["note"] is None and v["emailNote"] is None and "Brushing reducer blends" not in (v["print"] or "") for v in (s, x)),
            (s["label"], x["label"]))
    drive("awlgrip", "roll"); p.setv("inputValue", ""); time.sleep(0.3); e = p.ev(AWL)
    b.check("R1 clearing the amount removes the note", e["note"] is None and e["emailNote"] is None, e)
    drive("awlgrip", "roll")
    p.ev("""(() => { window.getAuthState = () => ({ user: { email: 'person@example.test' } }); window.markEmailCaptured = async () => {};
      Object.defineProperty(_sb, 'functions', { configurable: true, get: () => ({ invoke: async (n, o) => { window.__sent = o.body; return { data: {}, error: null }; } }) });
      window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: window.getAuthState() })); return 1; })()""")
    p.click("#btnEmailResults"); time.sleep(0.5)
    sent = p.ev("window.__sent || null") or {}
    limit = int(re.search(r"MAX_RESULTS_HTML\s*=\s*(\d+)", (REPO / "supabase/functions/send-results/handler.ts").read_text(encoding="utf-8")).group(1))
    html = sent.get("resultsHtml", "")
    b.check("R1 Email Me (captured, not sent) carries the note within the server's %d character limit" % limit, NOTE in html and len(html) <= limit, len(html))
    pdf = base64.b64decode(br.ws.call("Page.printToPDF", {"printBackground": True})["data"])
    b.check("R1 the print sheet is one page", len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", pdf)) == 1)
    b.check("R1 no page errors", p.errs() == [], p.errs())


def r2(br, p, base):
    read = "(() => ({ label: document.getElementById('temp-unit-label').textContent, temp: document.getElementById('temperature').value, pct: document.getElementById('mekp-percentage').textContent, vol: document.getElementById('resin-volume').textContent }))()"
    for path, label, temp in (("/clothcalc.html", "°F", "68"), ("/clothcalc.html?celsius", "°C", "20")):
        p.go(path); p.setv("length", "100"); p.setv("width", "50"); time.sleep(0.4)
        d = p.ev(read)
        b.check("R2 page opening at %s %s: shown in %s and calculated in %s (MEKP 2.0%%)" % (temp, label, label, label), d["label"] == label and d["temp"].startswith(temp) and d["pct"].startswith("2.0"), d)
    b.check("R2 no page errors", p.errs() == [], p.errs())


CONTROLS = """(() => [...document.querySelectorAll('input, select, textarea')].filter(e => !e.closest('.modal, .modal-overlay') && e.id && e.type !== 'email' && !e.closest('.mp-email-capture'))
  .map(e => e.id + '=' + (e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value)).concat([...document.querySelectorAll('.mp-unit-btn[aria-pressed="true"]')].map(x => 'pressed ' + x.textContent.trim())))()"""


def back(br, p, base):
    for page in CALCS:
        p.go("/%s.html" % page); time.sleep(0.3)
        fresh = p.ev(CONTROLS)
        p.ev("""(() => { const seen = {}; [...document.querySelectorAll('.mp-unit-btn[aria-pressed="false"]')].forEach(x => { const k = [...x.attributes].map(a => a.name).find(n => n.startsWith('data-')); if (!seen[k] && !x.disabled) { seen[k] = 1; x.click(); } });
          document.querySelectorAll('input[type=number]').forEach(i => { if (i.getClientRects().length) { i.value = '7'; i.dispatchEvent(new Event('input', { bubbles: true })); } }); return 1; })()""")
        time.sleep(0.5); changed = p.ev(CONTROLS)
        br.ws.call("Page.navigate", {"url": base + "/about.html"}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.0)
        br.ev("history.back(); 1"); time.sleep(3.5)
        now = br.ev(CONTROLS)
        kind = br.ev("location.pathname + ' ' + performance.getEntriesByType('navigation')[0].type")
        b.check("BACK %s: rebuilt by Back, every control and unit button as on a fresh load" % page, kind == "/%s.html back_forward" % page and changed != fresh and now == fresh,
                (kind, sorted(set(now) ^ set(fresh))))


def dates(br, p, base):
    ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
    wrong, count = [], 0
    for url in ET.parse(SITE / "sitemap.xml").getroot():
        path = url.find(ns + "loc").text.replace("https://chemcalc.co/", "") or "index.html"
        committed = subprocess.run(["git", "log", "-1", "--format=%cs", "--", "testing/" + path], cwd=REPO, capture_output=True, text=True, check=True).stdout.strip()
        count += 1
        if url.find(ns + "lastmod").text != committed:
            wrong.append((path, url.find(ns + "lastmod").text, committed))
    b.check("DATES all %d sitemap lastmod values equal the page's last commit date" % count, count > 0 and not wrong, wrong)


SECTIONS = {"R1": r1, "R2": r2, "BACK": back, "DATES": dates}


def main():
    only = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else list(SECTIONS)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), CelsiusSite); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for name in only:
            br = sip.Browser(width=1280, height=1000)
            try:
                br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": b.BLOCK})
                SECTIONS[name](br, b.Page(br, base), base)
            except Exception as e:
                b.check("%s ran to the end" % name, False, str(e)[:300])
            finally:
                br.close()
    finally:
        srv.shutdown()
    print("%d of %d checks passed" % (sum(b.results), len(b.results)))
    sys.exit(0 if b.results and all(b.results) else 1)


if __name__ == "__main__":
    main()
