"""Checks the wording, links and structured data of the Training page and of the pages that point to it.

    python tools/verify/training_page_check.py [site folder]

Reads the files only; no server or browser. Every expected line is compared word for word. Exit code 0 only
if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import html.parser
import json
import pathlib
import re
import sys

SITE = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parents[2] / "testing")
URL = "https://chemcalc.co/training.html"
AREA = "Central Florida, from Cape Canaveral to Ormond Beach"
NAME = "Training & Tele-Guiding"
TITLE = "Marine Repair Training & Tele-Guiding | ChemCalc"
DESC = "Learn fiberglass and gelcoat repair, or prep and paint, with a hands-on lesson at your boat, a tele-guiding video call, or a written repair game plan."
SERVICE_DESC = "Hands-on lessons at your boat, tele-guiding video calls and written repair game plans for fiberglass and gelcoat repair, and prep and paint."
PANEL = "Press Book under the option you want. The contact form opens with Training and your option already chosen. Payment details sent after you book."

# the six lines of the Booking and payment card, in order
TERMS = [
    "Bookings are paid up front. Hands-on lessons can be paid in cash at the start of the lesson, before any work begins. Video calls and game plans are paid before the call.",
    "Cash preferred. I also accept Venmo, Cash App, Zelle, PayPal and credit cards (3% credit card surcharge). Payment details sent after you book.",
    "No refunds for unused prepaid time. Unused time becomes a dollar credit, good for 30 days from that lesson, on any of my services.",
    "Credit is the unused hours times the hourly rate you paid: $150 per hour for hourly lessons and the half day, $137.50 per hour for the full day.",
    "Need to reschedule? Tell me at least 48 hours before your session and we'll pick a new time at no charge. With less notice, the session counts as used, with no credit.",
    "If weather stops a hands-on lesson, we reschedule at no charge.",
]


def book(o):
    return "contact.html?subject=Inquiry%%20about%%20Training%%20%%26%%20Tele-Guiding&offer=%s&source=training-%s" % (o, o)


PAGE = [
    ("h1", "Training & Tele-Guiding"),
    ("p", "Learn to do the repair yourself. I teach fiberglass and gelcoat repair, and prep and paint, including how to mix and apply with the ChemCalc calculators. Learn at your boat, over a video call, or from a written plan."),
    ("h2", "What I teach"),
    ("li", "Fiberglass and gelcoat repair"),
    ("li", "Prep and paint: mixing and applying, using the ChemCalc calculators"),
    ("h2", "Choose how to learn"),
    ("h3", "Hands-on lesson at your boat"),
    ("li", "$150 per hour, 2-hour minimum ($300)"),
    ("li", "Half day (4 hours), prepaid: $600"),
    ("li", "Full day (8 hours), prepaid: $1,100"),
    ("li", "Extra time: $150 per hour, paid before I leave the boat"),
    ("li", "Driving: charged as time at $125 per hour each way, paid up front with the lesson"),
    ("li", "Materials are extra. Buy them yourself, or I supply them at my usual price."),
    ("a", "Book an hourly lesson"), ("a", "Book a half day"), ("a", "Book a full day"),
    ("h3", "Tele-guiding video call"),
    ("li", "Your first 15-minute call is free"),
    ("li", "Then $60 per 30 minutes"),
    ("li", "Call fees are credited toward an on-site lesson or repair booked within 30 days of the call"),
    ("a", "Book a video call"),
    ("h3", "Repair game plan: $150 flat"),
    ("li", "A written, step-by-step plan for your repair"),
    ("li", "A materials list from the ChemCalc calculators, with kit links"),
    ("li", "One 30-minute call"),
    ("a", "Book a game plan"),
    ("h2", "Booking and payment"),
    *[("p", line) for line in TERMS[:2]],
    *[("p", line) for line in TERMS[2:]],
    ("h2", "Service area"),
    ("p", "Hands-on lessons cover Central Florida, from Cape Canaveral to Ormond Beach. I'm also available to travel further at the client's expense."),
    ("h2", "Questions"),
    ("h3", "What should I have ready for a video call?"),
    ("p", "A phone or tablet with a working camera, good light on the repair, and the products you plan to use, with their labels showing."),
    ("h3", "What if my repair needs more than one lesson?"),
    ("p", "Book another lesson. If you prepaid a half or full day and have time left, the unused time becomes credit for 30 days from that lesson, so you can use it on the next visit."),
]
LINKS = [book("hands-on-hourly"), book("hands-on-half-day"), book("hands-on-full-day"), book("video-call"), book("game-plan")]
OPTIONS = ["Hands-on lesson, hourly (2-hour minimum)", "Hands-on lesson, half day (4 hours)", "Hands-on lesson, full day (8 hours)",
           "Tele-guiding video call", "Repair game plan", "Not sure yet"]
PITCH = "ChemCalc is more than calculators — we offer hands-on marine repair services, training, and custom fabrication for boat owners and yards in Central Florida and beyond."
HELP_GUEST = NAME + " — I offer hands-on lessons at your boat, video calls, or a written repair game plan. See the Training page for prices."
HELP_PRO = NAME + " — I offer hands-on lessons, video calls and repair game plans. See the Training page for prices and booking."
LLMS = ("- [Training & Tele-Guiding](https://chemcalc.co/training.html): Fiberglass and gelcoat repair, and prep and paint: hands-on lessons "
        "at your boat, tele-guiding video calls and written repair game plans, with prices and booking terms.")

results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:600],)))


class Node:
    def __init__(self, tag, attrs, parent):
        self.tag, self.attrs, self.parent, self.items = tag, dict(attrs), parent, []

    def classes(self):
        return (self.attrs.get("class") or "").split()

    def text(self):
        return " ".join("".join(i if isinstance(i, str) else i.text() for i in self.items).split())

    def walk(self):
        yield self
        for i in self.items:
            if isinstance(i, Node):
                yield from i.walk()


class Tree(html.parser.HTMLParser):
    VOID = ("area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr", "use", "path")

    def __init__(self):
        super().__init__()
        self.root = self.at = Node("#root", [], None)

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.at)
        self.at.items.append(node)
        if tag not in self.VOID:
            self.at = node

    def handle_startendtag(self, tag, attrs):
        self.at.items.append(Node(tag, attrs, self.at))

    def handle_endtag(self, tag):
        node = self.at
        while node.parent is not None and node.tag != tag:
            node = node.parent
        if node.parent is not None:
            self.at = node.parent

    def handle_data(self, data):
        self.at.items.append(data)


def read(name):
    path = SITE / name
    return path.read_text(encoding="utf-8").replace("\r\n", "\n") if path.exists() else ""


def parse(name):
    tree = Tree()
    tree.feed(read(name))
    return tree.root


def find(root, tag=None, cls=None, ident=None):
    return [n for n in root.walk() if (tag is None or n.tag == tag) and (cls is None or cls in n.classes()) and (ident is None or n.attrs.get("id") == ident)]


def metas(root):
    return {(n.attrs.get("name") or n.attrs.get("property")): n.attrs.get("content") for n in find(root, "meta")}


def json_ld(name):
    blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', read(name), re.S)
    try:
        return json.loads(blocks[0])
    except (ValueError, IndexError):
        return {}


# ---- training.html ----
page = parse("training.html")
m = metas(page)
title = find(page, "title")
canonical = [n.attrs.get("href") for n in find(page, "link") if n.attrs.get("rel") == "canonical"]
check("training.html title", title and title[0].text() == TITLE, title and title[0].text())
check("training.html description, og:description and twitter:description",
      [m.get("description"), m.get("og:description"), m.get("twitter:description")] == [DESC] * 3, m.get("description"))
check("training.html canonical, og:url, titles and images",
      canonical == [URL] and m.get("og:url") == URL and m.get("og:title") == TITLE and m.get("twitter:title") == TITLE
      and m.get("og:image") == m.get("twitter:image") == "https://chemcalc.co/images/chemcalc-og.jpg", [canonical, m.get("og:url")])
areas = find(page, "div", "mp-hero") + find(page, "main")
blocks = [(n.tag, n.text()) for a in areas for n in a.walk() if n.tag in ("h1", "h2", "h3", "p", "li", "a")]
differs = next((i for i, (x, y) in enumerate(zip(blocks, PAGE)) if x != y), None)
check("training.html headings, lines and buttons, word for word and in order", blocks == PAGE,
      (len(blocks), len(PAGE), differs is not None and (blocks[differs], PAGE[differs])))
links = [n.attrs.get("href") for a in find(page, "main") for n in find(a, "a")]
check("training.html five Book links", links == LINKS, links)
card = [[(n.tag, n.text()) for n in c.items if isinstance(n, Node)]
        for s in find(page, "section") if [h.text() for h in find(s, "h2")] == ["Booking and payment"] for c in find(s, "div", "mp-card")]
check("training.html Booking and payment card holds exactly the six lines, each its own paragraph", card == [[("p", t) for t in TERMS]], card)
sections = [(s.attrs.get("id"), [n.text() for n in find(s, "h3", "modal-title")], [n.text() for n in find(s, "p", "help-modal-pitch")])
            for s in find(page, "div", "help-modal-section")]
check("training.html Help dialog: three sections with the title and the panel text",
      sections == [(i, [NAME], [PANEL]) for i in ("helpContentGuest", "helpContentFree", "helpContentPro")], sections)


def cta(root, ident):
    return [(b.text(), [x.attrs.get("onclick") for x in find(b, "button")]) for s in find(root, "div", ident=ident) for b in find(s, "div", "help-modal-cta-box")]


services = parse("services.html")
check("training.html guest and free Help sections keep the services page's Pro boxes, Pro has none",
      cta(page, "helpContentGuest") == cta(services, "helpContentGuest") != [] and cta(page, "helpContentFree") == cta(services, "helpContentFree") != []
      and cta(page, "helpContentPro") == [], [cta(page, "helpContentGuest"), cta(page, "helpContentFree")])
libraries = re.findall(r'#BeginLibraryItem "([^"]+)"', read("training.html"))
scripts = lambda name: [n.attrs.get("src") for n in find(parse(name), "script") if n.attrs.get("src")]
check("training.html has the services page's library items and scripts in the same order",
      libraries == re.findall(r'#BeginLibraryItem "([^"]+)"', read("services.html")) and len(libraries) == 7 and scripts("training.html") == scripts("services.html"), libraries)
check("training.html has no inline style block or style attribute in its own content",
      not [n for a in areas for n in a.walk() if "style" in n.attrs or n.tag == "style"])

ld = json_ld("training.html")
service = ld.get("mainEntity", {})
check("training.html JSON-LD page and service",
      [ld.get("@type"), ld.get("name"), ld.get("url"), ld.get("description")] == ["WebPage", TITLE, URL, DESC]
      and [service.get(k) for k in ("@type", "serviceType", "name", "url", "description", "areaServed")] == ["Service", "Training", NAME, URL, SERVICE_DESC, AREA]
      and service.get("provider") == json_ld("services.html").get("mainEntity", [{}])[0].get("provider") is not None, service)
offers = [(o.get("name"), o.get("price"), o.get("priceCurrency"), o.get("priceSpecification", {}).get("unitText")) for o in service.get("offers", [])]
check("training.html JSON-LD five offers with the page's prices",
      offers == [("Hands-on lesson at your boat", 150, "USD", "hour"), ("Hands-on lesson at your boat: Half day (4 hours)", 600, "USD", None),
                 ("Hands-on lesson at your boat: Full day (8 hours)", 1100, "USD", None), ("Tele-guiding video call", 60, "USD", "30 minutes"),
                 ("Repair game plan", 150, "USD", None)], offers)
shown = " ".join(t for _, t in blocks)
missing = [part for o in offers for part in str(o[0]).split(": ") if part not in shown]
missing += [o[1] for o in offers if "${:,}".format(o[1] or 0) not in shown]
check("training.html JSON-LD offer names and prices are on the page", offers and not missing, missing)

# ---- services.html ----
cards = [c for c in find(services, "div", "mp-card") if [h.text() for h in find(c, "h3")] == [NAME]]
card = cards[0] if cards else Node("div", [], None)
check("services.html Training card text", [p.text() for p in find(card, "p", "mp-card-text")] == ["Learn fiberglass and gelcoat repair, or prep and paint, at your boat or over a video call."],
      [p.text() for p in find(card, "p")])
check("services.html Training card button", [(a.text(), a.attrs.get("href"), a.classes()) for a in find(card, "a")]
      == [("See Training Options", "training.html", ["mp-btn", "mp-btn--primary", "mp-btn--stick"])], [(a.text(), a.attrs.get("href")) for a in find(card, "a")])
pitches = [p.text() for p in find(services, "p", "help-modal-pitch")]
check("services.html both Help pitch lines", pitches == [PITCH, PITCH], pitches)
helps = [(s.attrs.get("id"), li.text(), [(a.text(), a.attrs.get("href")) for a in find(li, "a")])
         for s in find(services, "div", "help-modal-section") for li in find(s, "li") if li.text().startswith(NAME)]
link = [("Training page", "training.html")]
check("services.html Help Training lines and their links",
      helps == [("helpContentGuest", HELP_GUEST, link), ("helpContentFree", HELP_GUEST, link), ("helpContentPro", HELP_PRO, link)], helps)
training = next((s for s in json_ld("services.html").get("mainEntity", []) if s.get("serviceType") == "Training"), {})
check("services.html JSON-LD Training service",
      [training.get("description"), training.get("url"), training.get("areaServed")]
      == ["Hands-on lessons at your boat, tele-guiding video calls and written repair game plans.", URL, AREA], training)

repair = [p.text() for p in find(services, "p", "mp-card-text") if "structural and cosmetic marine repairs" in p.text()]
check("services.html Repair card names the service area",
      repair == ["We offer top-tier structural and cosmetic marine repairs. Our mobile service proudly covers %s, bringing expertise directly to your vessel. "
                 "We're also available to travel further at the client's expense, ensuring your project gets the attention it deserves, wherever you are. "
                 "We utilize only the finest materials and techniques to restore your vessel to its prime condition." % AREA], repair)
repairs = [li.text() for s in find(services, "div", "help-modal-section") for li in find(s, "li") if li.text().startswith("Professional Repair Services")]
check("services.html both Help Repair lines name the service area",
      repairs == ["Professional Repair Services — Fiberglass, gelcoat, paint, and structural repairs. Mobile service covers Central Florida (Cape Canaveral to Ormond Beach)."] * 2, repairs)
areas_ld = [(s.get("serviceType"), s.get("areaServed")) for s in json_ld("services.html").get("mainEntity", []) if "areaServed" in s]
check("services.html JSON-LD Repair service area", ("Marine Repair", AREA) in areas_ld, areas_ld)

# ---- index.html, contact.html, llms.txt, sitemap.xml ----
home = parse("index.html")
line = "Mobile repair service across Central Florida — Cape Canaveral to Ormond Beach."
check("index.html service area line", line in home.text(), line)
panel = "Mobile marine repair across Central Florida — from Cape Canaveral to Ormond Beach. Travel beyond that area is available at the client’s expense."
check("contact.html service area panel", panel in parse("contact.html").text(), panel)
old = [(p.relative_to(SITE).as_posix(), hit) for p in sorted(SITE.rglob("*")) if p.suffix in (".html", ".lbi", ".js", ".txt", ".xml", ".json")
       for hit in re.findall(r"[Tt]he\s+Cape\b(?!\s+Canaveral)|\bCape\s+to\b|Everything is paid up front", p.read_text(encoding="utf-8", errors="replace"))]
check("no file says \"the Cape\" or \"Cape to\" for the place, or the replaced payment line", SITE.is_dir() and not old, old)
paragraph = [p for p in find(home, "p", "mp-card-text") if "hands-on training sessions" in p.text()]
check("index.html sentence unchanged, with the words linked to the Training page",
      len(paragraph) == 1 and paragraph[0].text() == "Benefit from marine repair consultations, hands-on training sessions, and custom project support tailored to your needs."
      and [(a.text(), a.attrs.get("href")) for a in find(paragraph[0], "a")] == [("hands-on training sessions", "training.html")], [p.text() for p in paragraph])
contact = parse("contact.html")
label = [n for n in find(contact, "label") if n.attrs.get("for") == "trainingOffer"]
own = " ".join("".join(i for i in label[0].items if isinstance(i, str)).split()) if label else None
check("contact.html field label", own == "Training option", own)
select = [n for n in find(contact, "select") if n.attrs.get("id") == "trainingOffer" and n.attrs.get("name") == "trainingOffer"]
options = [(o.attrs.get("value"), o.text()) for s in select for o in find(s, "option")]
check("contact.html options, each sent as its visible text", options == [("", "Choose an option")] + [(o, o) for o in OPTIONS], options)
check("contact.html Training message placeholder text", "trainingPrompt: 'What you want to learn, the repair or paint job, and three dates that work for you.'" in read("contact.html"))
lines = read("llms.txt").split("\n")
after = next((i for i, ln in enumerate(lines) if "(https://chemcalc.co/services.html)" in ln), None)
check("llms.txt line under Services, after the services line", after is not None and lines[after + 1] == LLMS, lines[(after or 0) + 1:(after or 0) + 2])
entry = re.search(r"<loc>%s</loc>\s*<lastmod>\d{4}-\d\d-\d\d</lastmod>\s*<changefreq>monthly</changefreq>\s*<priority>0\.8</priority>" % re.escape(URL), read("sitemap.xml"))
check("sitemap.xml lists the Training page, monthly, priority 0.8", bool(entry))

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
