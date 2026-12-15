"""Add to Trello puts each repair's price, the labor rate and the materials total on the card (the DMG Clock app builds bills
from the card text), stops before anything is asked, saved or sent when they do not add up to the estimate total, keeps the
user's own notes on an update, never renames the card, and the update comment says when and by whom.

On the real estimate page in headless Chrome/Edge: the estimate is loaded with loadDraft(), the amounts are the ones the page
works out and shows, and Trello, Supabase and the PDF service are faked (nothing is sent).

    python tools/verify/trello_card_amounts_check.py

CHEMCALC_SITE points it at another tree. DevTools port 9381. The browser's clock and time zone are fixed (14 December 2026,
2:41 PM in New York), so the check gives the same result on any day and in any time zone.
"""
import http.server, json, re, sys, threading, time

import save_in_place_check as sip
import batch_1212_check as b
import batch_1214_check as k

sip.PORT = 9381

ESTIMATE = {
    "estimateNumber": "EST-20261214-0001", "estimateDate": "2026-12-14", "estimateValidUntil": "2026-12-24", "hourlyRate": "85",
    "clientFirst": "Ada", "clientLast": "Lovelace", "clientPhone": "555-0100", "clientEmail": "ada@example.test",
    "boatYear": "2004", "boatMake": "Robalo", "boatModel": "R240", "boatName": "Spyder", "boatHIN": "HIN123",
    "scopeNotes": "Repair the keel.", "materialsMarkup": 40,
    "materials": [{"name": "Resin", "cost": 100, "markup": 40, "qty": 1}, {"name": "Cloth", "cost": 12.35, "markup": 40, "qty": 3}],
    "tasks": [{"name": "Keel repair", "rows": [{"name": "Grind", "hours": 1.3}]}, {"name": "Gel coat", "rows": [{"name": "Spray", "hours": 2.75}]}],
}

# What testing/trello.js at 07eea64 wrote for ESTIMATE (captured by running that code): the card as it was before this change.
OLD_NAME = "Ada Lovelace - Spyder - Robalo - HIN123 - EST-20261214-0001"
OLD_DESC = "**Estimate:** EST-20261214-0001\n**Date:** 12/14/2026\n**Valid Until:** 12/24/2026\n\n**Client:** Ada Lovelace\n**Phone:** 555-0100\n**Email:** ada@example.test\n\n**Vessel:** 2004 Robalo R240\n**Boat Name:** Spyder\n**HIN:** HIN123\n\n**Total:** $536.12\n\n**Scope of Work:**\nRepair the keel.\n- Keel repair (1.3 hrs)\n- Gel coat (2.8 hrs)\n\n[View Estimate on ChemCalc](https://chemcalc.co/estimate.html?draft=00000000-0000-4000-8000-000000000001)"

NEW_LINES = ["**Total:** $536.12", "**Rate:** $85.00/hr", "**Materials:** $191.87"]
TASK_LINES = ["- Keel repair (1.3 hrs): $110.50", "- Gel coat (2.75 hrs): $233.75"]

# The page clock is moved to a fixed moment (the time keeps running) and the zone is New York, whatever the PC says
FIXED_CLOCK = """(() => { const R = Date, off = Date.UTC(2026, 11, 14, 19, 41, 0) - R.now();
  function F(...a) { if (!(this instanceof F)) return new R(R.now() + off).toString(); return a.length ? new R(...a) : new R(R.now() + off); }
  F.prototype = R.prototype; F.now = () => R.now() + off; F.UTC = R.UTC; F.parse = R.parse; Date = F; })()"""


def run(br, p, capture=False):
    p.go("/estimate.html")
    p.ev("window.__collect = collectEstimateData; window.__money = window._cardMoney; 1")
    p.ev(k.TRELLO_SETUP)
    p.ev("window.collectEstimateData = window.__collect; window._cardMoney = window.__money; 1")   # the real ones: the card is built from the page
    p.ev("window.__saves = 0; window.__modals = 0; const __save = window.saveCurrentEstimate; window.saveCurrentEstimate = async () => { window.__saves++; return __save(); }; 1")

    def load(**over):
        p.ev("loadDraft(%s, null); 1" % json.dumps(dict(ESTIMATE, **over)))

    def press(answer=None):
        p.ev("__t.calls = []; __t.alerts = []; __t.confirms = []; window.__saves = 0; window.__modals = 0; window.__done = false; addToTrello().then(() => { window.__done = true; }); 1")
        for _ in range(60):
            time.sleep(0.1)
            if p.ev("getComputedStyle(document.getElementById('trelloPdfChoiceModal')).display") == "flex":
                p.ev("window.__modals++; 1")
                if answer:
                    p.ev("Array.from(document.querySelectorAll('#trelloPdfChoiceButtons button')).find(x => x.textContent === %s).click(); 1" % json.dumps(answer))
            if p.ev("window.__done"):
                break
        return [c["action"] for c in p.ev("__t.calls")], p.ev("__t.alerts")

    def call(action):
        return p.ev("__t.calls.find(c => c.action === %s) || {}" % json.dumps(action))

    def shown():
        return p.ev("Array.from(document.querySelectorAll('[id^=taskSubtotal]')).map(e => e.textContent)"), p.ev("document.getElementById('materialsSubtotal').textContent")

    load()
    actions, alerts = press()
    card = call("card")
    name, desc = card.get("name", ""), card.get("desc", "")
    if capture:
        print(json.dumps({"name": name, "desc": desc}))
        return
    lines = desc.split("\n")
    prices, materials = shown()

    task_lines = [l for l in lines if l.startswith("- ")]
    b.check("card: each task line ends with the Labor Subtotal the page shows for that repair",
            prices == ["$110.50", "$233.75"] and task_lines == TASK_LINES, (prices, task_lines))
    at = lines.index(NEW_LINES[0]) if NEW_LINES[0] in lines else -99
    b.check("card: Rate and Materials (with markup, as the page shows it) follow Total",
            materials == "$191.87" and lines[at:at + 3] == NEW_LINES, (materials, lines[at:at + 4]))
    stripped = [re.sub(r"^(- .* hrs\)): \$[\d,.]+$", r"\1", l).replace("(2.75 hrs)", "(2.8 hrs)") for l in lines if l not in NEW_LINES[1:]]
    b.check("card: the name and every other description line are as 07eea64 wrote them, plus those additions and the 2.75 hours",
            name == OLD_NAME and "\n".join(stripped) == OLD_DESC and len(lines) == len(OLD_DESC.split("\n")) + 2 and len(desc) - len(OLD_DESC) > 40, (name, desc))
    b.check("card: a new card's PDF is named V1", call("attach").get("filename", "").endswith(" V1.pdf") and call("attach").get("filename", "")[:-7] + ".pdf" == p.ev("estimateFileName(collectEstimateData(), '')"), call("attach"))

    # the sum check: a normal estimate goes through (also with a rate whose prices are rounded); a planted mismatch is stopped before anything else
    normal = actions == ["card", "attach"] and "Card added to Trello" in alerts[0]
    load(hourlyRate="99.99")
    actions_r, alerts_r = press()
    normal_rounded = actions_r == ["card", "attach"] and "**Rate:** $99.99/hr" in call("card").get("desc", "")
    load()
    p.ev("document.getElementById('materialsSubtotal').textContent = '$186.87'; window.currentPrintStyle = 'itemized'; 1")   # the page's figures no longer add up, on a view that asks first
    actions_m, alerts_m = press()
    msg = alerts_m[0] if alerts_m else ""
    saves_m, modals_m = p.ev("[window.__saves, window.__modals]")
    b.check("sum check: a normal estimate goes through, a planted mismatch is stopped with the four amounts",
            normal and normal_rounded and actions_m == [] and all(x in msg for x in ("would not add up", "$344.25", "$186.87", "$536.12", "Difference: $5.00")),
            (normal, normal_rounded, actions_m, msg))
    b.check("sum check: a mismatch stops before the version question appears and before any save", saves_m == 0 and modals_m == 0 and "saved or sent" in msg, (saves_m, modals_m, msg))
    p.ev("window.currentPrintStyle = 'summary'; 1")

    def unnamed_repair(hours):
        # a new repair is always given a name ("Repair Task 3"), so it is unnamed when the user empties its name box
        load(tasks=ESTIMATE["tasks"] + [{"name": "Extra", "rows": [{"name": "Extra", "hours": hours}]}])
        p.ev("(() => { const e = Array.from(document.querySelectorAll('.repair-name-input')).pop(); e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()")
        return p.ev("Array.from(document.querySelectorAll('.repair-card')).pop().getAttribute('data-task-id')")

    tid = unnamed_repair(2)
    actions_u, alerts_u = press()
    unnamed_lines = [l for l in call("card").get("desc", "").split("\n") if l.startswith("- ")]
    b.check("empty name: a priced repair with no name is listed as \"Repair Task <id>\", the sum check passes and the card is created",
            actions_u == ["card", "attach"] and unnamed_lines == TASK_LINES + ["- Repair Task %s (2.0 hrs): $170.00" % tid], (actions_u, unnamed_lines, alerts_u))
    tid = unnamed_repair(0)
    actions_z, _ = press()
    b.check("empty name: a repair with no name and no price is listed too, at $0.00",
            actions_z == ["card", "attach"] and [l for l in call("card").get("desc", "").split("\n") if l.startswith("- ")] == TASK_LINES + ["- Repair Task %s (0.0 hrs): $0.00" % tid], (actions_z, call("card")))

    # hours on the task lines: two decimals, one when the second is 0
    load(tasks=[{"name": "A", "rows": [{"name": "x", "hours": 8.75}]}, {"name": "B", "rows": [{"name": "x", "hours": 9}]}, {"name": "C", "rows": [{"name": "x", "hours": 1.3}]}])
    actions_h, _ = press()
    hour_lines = [re.sub(r": \$.*$", "", l) for l in call("card").get("desc", "").split("\n") if l.startswith("- ")]
    b.check("hours: 8.75 shows 8.75, 9 shows 9.0 and 1.3 shows 1.3", actions_h == ["card", "attach"] and hour_lines == ["- A (8.75 hrs)", "- B (9.0 hrs)", "- C (1.3 hrs)"], (actions_h, hour_lines))

    # the update path: same builder, same check, the comment
    UPDATE = "Update that card with a new version"
    p.ev("window.getProfile = () => ({ full_name: 'Leo Tester', biz_name: 'Test Marine' }); window.getUser = () => ({ email: 'person@example.test' }); 1")
    old_card = "__t.linked = 'cardOLD01'; __t.card = { id: 'cardOLD01', name: %s, desc: %s, closed: false }; __t.attachments = [{ id: 'att1', name: estimateFileName(collectEstimateData(), ''), date: '2026-12-01' }]; 1"

    load()
    p.ev(old_card % (json.dumps(OLD_NAME), json.dumps(OLD_DESC)))
    p.ev("document.getElementById('materialsSubtotal').textContent = '$186.87'; window.currentPrintStyle = 'itemized'; 1")
    actions, alerts = press(UPDATE)
    b.check("sum check: on an estimate already on a card nothing is asked, saved or sent to Trello either",
            actions == [] and "would not add up" in (alerts[0] if alerts else "") and p.ev("[window.__saves, window.__modals]") == [0, 0], (actions, alerts))
    p.ev("window.currentPrintStyle = 'summary'; 1")

    today = p.ev("new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })")
    head = r"Estimate updated %s at \d{1,2}:\d\d (AM|PM) (by %%s )?\(version 2\)\." % re.escape(today)

    def comment(who, desc, **over):
        load(**over)
        p.ev(old_card % (json.dumps(OLD_NAME), json.dumps(desc)))
        press(UPDATE)
        text = call("comment").get("text", "").split("\n")
        first = re.fullmatch(head % re.escape(who), text[0]) if who else re.fullmatch(head.replace("(by %s )?", "") , text[0])
        ok = len(text) > 2 and first is not None and (who == "" or text[0].find(" by %s " % who) > 0) and text[1].startswith("Use for final billing: ")
        return ok, text

    longer = [{"name": "Keel repair", "rows": [{"name": "Grind", "hours": 2}]}, ESTIMATE["tasks"][1]]
    ok, text = comment("Leo", OLD_DESC, tasks=longer)
    b.check("update, card from before: says when and by whom; lists total and hours, no price, rate or materials to compare",
            ok and text[2:] == ["- Total: $536.12 → $595.62", "- Task hours: Keel repair 1.3 → 2.0"], text)
    desc_now = call("updateCard").get("desc", "")
    b.check("update: the card's description is rewritten with the same three new figures",
            "**Rate:** $85.00/hr" in desc_now and "- Keel repair (2.0 hrs): $170.00" in desc_now and "**Materials:** $191.87" in desc_now, desc_now)
    b.check("update: the card's own name is sent back, not a newly worked-out one", call("updateCard").get("name") == OLD_NAME, call("updateCard"))
    b.check("update, card made before the version numbers: the new PDF is uploaded as V2, then the plain one is renamed V1",
            [c["action"] for c in p.ev("__t.calls")] == ["cardState", "attach", "versionAttachment", "updateCard", "comment"] and call("attach").get("filename", "").endswith(" V2.pdf")
            and call("versionAttachment").get("newName", "").endswith(" V1.pdf"), [c["action"] for c in p.ev("__t.calls")])

    ok, text = comment("Leo", desc, hourlyRate="90", materials=ESTIMATE["materials"][:1])
    b.check("update, card with prices: lists each changed price, the rate and the materials",
            ok and text[2:] == ["- Total: $536.12 → $504.50", "- Rate: $85.00/hr → $90.00/hr", "- Materials: $191.87 → $140.00",
                                "- Task price: Keel repair $110.50 → $117.00", "- Task price: Gel coat $233.75 → $247.50"], text)

    p.ev("window.getProfile = () => ({ full_name: '', biz_name: 'Test Marine' }); 1")
    ok, text = comment("Test Marine", desc)
    b.check("update comment: with no name on the account it is signed with the business name", ok, text)
    p.ev("window.getProfile = () => ({}); 1")
    ok, text = comment("", desc)
    b.check("update comment: with no name and no business name it has no \"by\" and no email text",
            ok and " by " not in text[0] and not any("person" in t or "example" in t for t in text), text)
    p.ev("window.getProfile = () => ({ full_name: 'Leo Tester', biz_name: 'Test Marine' }); 1")

    # the user's own text on the card: kept above and below, the name never changed, the changes list ignores it
    block_old = desc
    above, below = "Gate code 1234.\nCall Ada Monday.\n\n", "\n\nTodo: order cloth\n- a line I added\r\nend"
    load(hourlyRate="90", materials=ESTIMATE["materials"][:1])
    p.ev(old_card % (json.dumps(OLD_NAME + " (hand renamed)"), json.dumps(above + block_old + below)))
    actions, _ = press(UPDATE)
    sent = call("updateCard").get("desc", "")
    new_block = sent[len(above):len(sent) - len(below)]
    b.check("update keeps notes: the text above and below ChemCalc's lines stays byte for byte and only that span is replaced",
            sent.startswith(above) and sent.endswith(below) and "**Rate:** $90.00/hr" in new_block and block_old.split("\n")[0] == new_block.split("\n")[0] and block_old not in sent
            and new_block.endswith("[View Estimate on ChemCalc](" + new_block.split("[View Estimate on ChemCalc](")[1]) and sent.count("**Estimate:** ") == 1, sent)
    b.check("update keeps the name: a name the user changed on the card is sent back unchanged", call("updateCard").get("name") == OLD_NAME + " (hand renamed)", call("updateCard"))
    changes = call("comment").get("text", "")
    b.check("update keeps notes: the changes in the comment come from ChemCalc's lines only", "Gate code" not in changes and "Todo" not in changes and "- Rate: $85.00/hr → $90.00/hr" in changes, changes)
    p.ev(old_card % (json.dumps(OLD_NAME), json.dumps("Call Ada Monday. Gate code 1234.")))
    press(UPDATE)
    sent = call("updateCard").get("desc", "")
    b.check("update keeps notes: with ChemCalc's lines gone the new block goes first, then a blank line, then the old text",
            sent.endswith("\n\nCall Ada Monday. Gate code 1234.") and sent.startswith("**Estimate:** EST-20261214-0001\n"), sent[-120:])
    p.ev(old_card % (json.dumps(OLD_NAME), json.dumps("x" * 17000)))
    actions, alerts = press(UPDATE)
    b.check("update keeps notes: a merged description over 16384 characters stops before anything is uploaded or changed",
            actions == ["cardState"] and "16384" in (alerts[0] if alerts else "") and "Nothing was uploaded" in alerts[0], (actions, alerts))
    b.check("the button is free again and no page errors", p.ev("[_trelloAddBusy, document.getElementById('addToTrelloBtn').disabled]") == [False, False] and p.errs() == [], p.errs())


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), sip.Site); base = "http://127.0.0.1:%d" % srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    br = sip.Browser(width=1280, height=1000)
    try:
        br.ws.call("Network.enable"); br.ws.call("Network.setBlockedURLs", {"urls": b.BLOCK + ["*ipapi.co*"]})
        br.ws.call("Emulation.setTimezoneOverride", {"timezoneId": "America/New_York"})
        b.HOOK = b.HOOK + ";" + FIXED_CLOCK
        run(br, b.Page(br, base), capture="--capture" in sys.argv)
    except Exception as e:
        b.check("ran", False, e)
    finally:
        br.close()
        srv.shutdown()
    bad = sum(1 for r in b.results if not r)
    print("%d of %d checks passed" % (len(b.results) - bad, len(b.results)))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
