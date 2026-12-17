"""Checks how the pages load shared scripts.

    python tools/verify/script_tags_check.py [site folder]

Reads the pages only; no server or browser. Every page that loads the account script loads it from the same address,
with no query string, and no page loads a library for drawing a PDF in the browser. Exit code 0 only if every check
passes.
"""
import sys
sys.dont_write_bytecode = True
import pathlib
import re
import sys

from common import SITE

site = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else SITE
pages = {p.name: p.read_text(encoding="utf-8", errors="replace") for p in sorted(site.glob("*.html"))}
tags = {name: re.findall(r'<script[^>]*\ssrc="([^"]*)"', text) for name, text in pages.items()}
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:600],)))


account = {name: [s for s in found if "global-account-modal.js" in s] for name, found in tags.items()}
account = {name: found for name, found in account.items() if found}
odd = {name: found for name, found in account.items() if found != ["/global-account-modal.js"]}
check("all %d pages that load the account script load /global-account-modal.js, once, with no query string" % len(account),
      account and not odd, odd)
drawing = {name: s for name, found in tags.items() for s in found if re.search(r"html2canvas|jspdf", s, re.I)}
check("no page loads html2canvas or jsPDF", pages and not drawing, drawing)

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
