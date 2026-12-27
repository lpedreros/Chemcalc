"""MEKP calculator checks: the real testing/mekpcalc.html runs in headless Chrome/Edge and is driven with its visible
Imperial/Metric and F/C buttons. Covers the resin-volume conversion on a measurement-system switch, the Key facts list,
and the Celsius temperature hint. Also drives the feedback form: its messages on the MEKP page, and on each of the four
pages that have the form, the body it sends, compared with send_feedback_real_payloads.json. The feedback function is
answered inside the page; nothing is sent.

    python tools/verify/mekp_system_switch_check.py            all cases (exit code 0 only if every case passes)
    python tools/verify/mekp_system_switch_check.py --inputs   prints cc and drops for six fixed inputs entered directly
                                                               (no switching), to compare two trees with CHEMCALC_SITE

Stdlib only. Needs Chrome or Edge (CHEMCALC_BROWSER overrides the path). Serves the site folder itself (CHEMCALC_SITE
overrides it); DevTools port 9372. Analytics calls are counted in the page, never sent.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, pathlib, sys, threading, time

from save_in_place_check import Browser, Site

HOOK = r"""
(() => {
  window.__errs = [];
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
  const ce = console.error; console.error = function () { window.__errs.push('console.error: ' + Array.from(arguments).join(' ')); return ce.apply(console, arguments); };
  window.__logs = 0;
  // Answers the feedback function inside the page and keeps each body it was sent. status 0 is a network failure.
  window.__feedback = { calls: [], status: 200 };
  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    if (String(input && input.url || input).indexOf('/functions/v1/send-feedback') === -1) return realFetch(input, init);
    window.__feedback.calls.push(JSON.parse(init.body));
    const status = window.__feedback.status;
    if (status === 0) return Promise.reject(new TypeError('Failed to fetch'));
    const answer = status === 200 ? { success: true, message: 'Feedback sent successfully' } : { error: 'Not sent' };
    return Promise.resolve(new Response(JSON.stringify(answer), { status: status, headers: { 'Content-Type': 'application/json' } }));
  };
})();
"""
KEY_FACTS = ["Hot weather (85°F and above): Use 1% to extend pot life.",
             "Warm weather (75–85°F): Use 1.5%.",
             "Mild weather (65–75°F): Use 2%.",
             "Cold weather (<65°F): Use 2.5% from 60–65°F and 3% below 60°F to ensure full cure.",
             "Never exceed 3% — excess MEKP weakens the final laminate."]
# The Fahrenheit hint for 72 F, character for character.
HINT_72F = "65–75°F — the resin behaves exactly as promised, which is rarer than you'd think."
HINT_22C = "18.3–23.9°C (65–75°F) — the resin behaves exactly as promised, which is rarer than you'd think."

SENT = "Thanks — your feedback has been sent."
TOO_LONG = "Please keep it under 3,000 characters."
NOT_SENT = "We couldn't send your feedback. Please try again later, or email info@thinkandengage.com."
BODIES = pathlib.Path(__file__).with_name("send_feedback_real_payloads.json")

results = []
def check(label, ok, detail=""):
    results.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + label + ((" -- " + str(detail)) if not ok and detail != "" else ""))


def main():
    inputs_only = "--inputs" in sys.argv
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    br = Browser(width=1280, height=1000)
    br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": ["*supabase.co*", "*google-analytics*", "*googletagmanager*", "*facebook*", "*doubleclick*"]})
    br.open(base + "/mekpcalc.html", HOOK)

    def ev(js): return br.ev(js)
    def load():
        br.ws.call("Page.navigate", {"url": base + "/mekpcalc.html"}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.2)
        # Count analytics calls without sending them: calculateMEKP() calls logCalculation() once per run with an amount above 0.
        ev("window.__logs = 0; window.logCalculation = function () { window.__logs++; }; 1")
    def state():
        return ev("""(() => { const g = id => document.getElementById(id); return { cc: g('mekpHeroValue').textContent.trim(), drops: g('mekpHeroDrops').textContent.trim(),
            vol: g('resinVolume').value, unit: g('volumeUnit').value, temp: g('ambientTemp').value, tunit: g('tempUnit').value,
            hint: g('tempAdvice').textContent.trim(), logs: window.__logs, errs: window.__errs.slice(),
            nan: /NaN|undefined/.test(document.querySelector('main').innerText) }; })()""")
    def system(s): ev("document.querySelector('button.mp-unit-btn[data-system=\"%s\"]').click(); 1" % s); time.sleep(0.3)
    def tunit(u): ev("document.querySelector('button.mp-unit-btn[data-unit=\"%s\"]').click(); 1" % u); time.sleep(0.3)
    def setv(i, v, evs=("input", "change")):
        ev("(() => { const e = document.getElementById(%s); e.value = %s; %s return 1; })()" % (json.dumps(i), json.dumps(v),
           " ".join("e.dispatchEvent(new Event(%s, {bubbles: true}));" % json.dumps(t) for t in evs))); time.sleep(0.25)
    def duratec(on):
        if on is None: return
        if ev("document.getElementById('usingDuratec').checked") != on: ev("document.getElementById('usingDuratec').click(); 1"); time.sleep(0.25)
    def res(s): return (s["cc"], s["drops"])

    try:
        if inputs_only:
            # Six inputs entered directly in their own system: no switch happens while the amount is set.
            cases = [("imperial", "fahrenheit", "oz", "32", "72", None, None), ("imperial", "fahrenheit", "gallon", "1", "72", None, None),
                     ("imperial", "fahrenheit", "quart", "1", "50", None, None), ("metric", "celsius", "ml", "500", "22", None, None),
                     ("metric", "celsius", "liter", "2", "35", None, None), ("metric", "celsius", "ml", "10", "18", False, "1.5")]
            for sysname, tu, unit, amount, temp, dur, slider in cases:
                load(); system(sysname); tunit(tu); duratec(dur)
                if slider: setv("customPercentage", slider)
                setv("volumeUnit", unit, ("change",)); setv("resinVolume", amount); setv("ambientTemp", temp)
                s = state(); print("INPUT %s %s %s at %s %s duratec=%s slider=%s -> %s cc, %s drops" % (sysname, amount, unit, temp, tu, dur, slider, s["cc"], s["drops"]))
            return 0

        print("=== T1 / T9: load ===")
        load(); s = state()
        pct = ev("document.getElementById('mekpPercentage').textContent")
        check("T1 load: 32 oz, 72 F at the default 2% gives 18.9 cc and 379 drops", (s["vol"], s["unit"], s["temp"], res(s)) == ("32", "oz", "72", ("18.9", "379"))
              and pct.startswith("Using 2.00%"), [s, pct])
        check("T9 page load does not convert the number (32, oz)", (s["vol"], s["unit"]) == ("32", "oz"), s)

        print("=== T2 / T3: Metric and back ===")
        logs0 = s["logs"]; system("metric"); s = state()
        check("T2 Metric: 946.35 ml, 22.2, 18.9 cc and 379 drops", (s["vol"], s["unit"], s["temp"], res(s)) == ("946.35", "ml", "22.2", ("18.9", "379")), s)
        check("T2 exactly one calculation (one analytics call) per switch", s["logs"] - logs0 == 1, s["logs"] - logs0)
        logs0 = s["logs"]; system("imperial"); s = state()
        check("T3 Imperial: 32 oz, 72 (shown as 72.0 by the existing temperature conversion), 18.9 cc and 379 drops", (s["vol"], s["unit"], float(s["temp"]), res(s)) == ("32", "oz", 72.0, ("18.9", "379")), s)
        check("T3 exactly one calculation per switch", s["logs"] - logs0 == 1, s["logs"] - logs0)

        print("=== T4-T7: unit mapping ===")
        load(); setv("volumeUnit", "gallon", ("change",)); setv("resinVolume", "1"); before = res(state()); system("metric"); s = state()
        check("T4 1 gallon -> 3.785 liter, 75.7 cc and 1514 drops, same as before the switch", (s["vol"], s["unit"], res(s)) == ("3.785", "liter", ("75.7", "1514")) and before == res(s), [before, s])
        load(); setv("volumeUnit", "quart", ("change",)); setv("resinVolume", "1"); system("metric"); s = state()
        check("T5 1 quart -> 946.35 ml, 18.9 cc and 379 drops", (s["vol"], s["unit"], res(s)) == ("946.35", "ml", ("18.9", "379")), s)
        load(); system("metric"); setv("volumeUnit", "ml", ("change",)); setv("resinVolume", "500"); before = res(state()); system("imperial"); s = state()
        check("T6 500 ml -> 16.91 oz, 10.0 cc and 200 drops (before: 10.0 / 200)", (s["vol"], s["unit"], res(s)) == ("16.91", "oz", ("10.0", "200")) and before == ("10.0", "200"), [before, s])
        load(); system("metric"); setv("volumeUnit", "liter", ("change",)); setv("resinVolume", "2"); before = res(state()); system("imperial"); s = state()
        check("T7 2 liter -> 0.528 gallon, 40.0 cc and 799 drops (before: 40.0 / 800)", (s["vol"], s["unit"], res(s)) == ("0.528", "gallon", ("40.0", "799")) and before == ("40.0", "800"), [before, s])

        print("=== T8: blank field ===")
        load(); setv("resinVolume", ""); system("metric"); a = state(); system("imperial"); b = state()
        check("T8 a blank field stays blank through Metric and Imperial, no NaN, no page error",
              a["vol"] == "" and b["vol"] == "" and not a["nan"] and not b["nan"] and not b["errs"], [a, b])

        print("=== T10: Key facts ===")
        lists = ev("""(() => Array.from(document.querySelectorAll('#how-it-works ul, #helpContentGuest .help-modal-bullets, #helpContentFree .help-modal-bullets'))
                    .map(u => Array.from(u.querySelectorAll('li')).map(li => li.textContent.replace(/\\s+/g, ' ').trim())))()""")
        if len(lists) != 3:  # fall back to every bullet list that starts with the Hot weather item, outside the Pro reference
            lists = ev("""(() => Array.from(document.querySelectorAll('ul')).filter(u => !u.closest('#helpContentPro'))
                        .map(u => Array.from(u.querySelectorAll('li')).map(li => li.textContent.replace(/\\s+/g, ' ').trim()))
                        .filter(l => l.length && l[0].startsWith('Hot weather')))()""")
        check("T10 all three Key facts copies show the five items in order", len(lists) == 3 and all(l == KEY_FACTS for l in lists), lists)

        print("=== T11: temperature hint ===")
        load(); s = state()
        check("T11 Fahrenheit 72 F: the hint is the f9ba3ee text, character for character", s["hint"] == HINT_72F, s["hint"])
        system("metric"); s = state()
        check("T11 Celsius 22.2 C: the hint gives 18.3-23.9C (65-75F) with the same sentence", s["temp"] == "22.2" and s["hint"] == HINT_22C, s["hint"])

        load(); system("metric"); system("imperial"); s = state()
        check("No page error and no NaN/undefined after the switches", not s["errs"] and not s["nan"], s["errs"])

        def wait_for(js, seconds=6.0):
            end = time.time() + seconds
            while time.time() < end:
                if ev(js): return True
                time.sleep(0.1)
            return False
        def fill(kind, text, email):
            ev("document.getElementById('feedbackBtn').click(); 1")
            setv("feedbackType", kind, ("change",)); setv("feedbackDescription", text); setv("feedbackReplyEmail", email)
        def send(status=200):
            ev("window.__feedback.calls.length = 0; window.__feedback.status = %d; document.getElementById('feedbackMsg').textContent = ''; 1" % status)
            ev("document.getElementById('feedbackSubmitBtn').click(); 1")
            wait_for("(() => { const b = document.getElementById('feedbackSubmitBtn'); return !b.disabled && document.getElementById('feedbackMsg').textContent !== ''; })()")
            return ev("""(() => { const g = id => document.getElementById(id); return { msg: g('feedbackMsg').textContent, calls: window.__feedback.calls.slice(),
                type: g('feedbackType').value, text: g('feedbackDescription').value, email: g('feedbackReplyEmail').value,
                button: g('feedbackSubmitBtn').textContent.trim(), enabled: !g('feedbackSubmitBtn').disabled, shown: getComputedStyle(g('feedbackModal')).display !== 'none' }; })()""")

        print("=== Feedback form: messages ===")
        load(); fill("Feature Request", "x" * 3001, "visitor@example.com"); f = send()
        check("3,001 characters: the length message, nothing sent, the text stays", f["msg"] == TOO_LONG and f["calls"] == [] and len(f["text"]) == 3001 and f["enabled"], [f["msg"], len(f["calls"]), len(f["text"])])
        for status, name in ((429, "over a limit (429)"), (502, "the email service failed (502)"), (503, "the function is unavailable (503)"), (400, "the input is refused (400)"), (0, "no network")):
            load(); fill("Other", "Typed by the visitor\nsecond line", "visitor@example.com"); f = send(status)
            check("%s: the failure message, and type, text and address stay in the form" % name,
                  f["msg"] == NOT_SENT and len(f["calls"]) == 1 and (f["type"], f["text"], f["email"]) == ("Other", "Typed by the visitor\nsecond line", "visitor@example.com")
                  and f["button"] == "Send Feedback" and f["enabled"] and f["shown"], f)
        load(); fill("Bug Report", "y" * 3000, ""); f = send()
        check("3,000 characters are sent: the success message and an emptied form", f["msg"] == SENT and len(f["calls"]) == 1 and len(f["calls"][0]["description"]) == 3000 and f["text"] == "", [f["msg"], len(f["calls"]), len(f["text"])])
        check("the form closes a moment after a successful send", wait_for("getComputedStyle(document.getElementById('feedbackModal')).display === 'none'", 4.0))

        print("=== Feedback form: what each page sends ===")
        for case in json.loads(BODIES.read_text(encoding="utf-8")):
            br.ws.call("Page.navigate", {"url": base + "/" + case["page"]}); br.ws.wait_event("Page.loadEventFired"); time.sleep(1.2)
            want = case["body"]
            fill(want["feedbackType"], want["description"], want["replyEmail"]); f = send()
            got = f["calls"][0] if len(f["calls"]) == 1 else {}
            fixed = ("calculatorName", "feedbackType", "description", "replyEmail")
            check("%s sends the stored body (name, type, text, address; a browser string and its own page address)" % case["page"],
                  f["msg"] == SENT and sorted(got) == sorted(want) and all(got[k] == want[k] for k in fixed)
                  and got["browserInfo"].startswith("Mozilla/") and got["sourceUrl"] == base + "/" + case["page"], got or f["msg"])
    finally:
        br.close(); srv.shutdown()
    print("\n%d of %d checks passed" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    sys.exit(main())
