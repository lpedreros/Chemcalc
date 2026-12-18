"""Checks the site icons.

    python tools/verify/icons_check.py [site folder]

Reads the files only; no server or browser. Every page that carries the shared head block links the ChemCalc icons
(/favicon.ico, /icons/chemcalc-icon.svg, /icons/chemcalc-apple-touch-icon-180.png) and links no other icon; the shared
head block says the same; manifest.json parses, keeps its name, start address and colours, and lists exactly the five
ChemCalc icons with their sizes, types and purposes; every icon file named by a page or the manifest exists, has its
recorded SHA-256 and has the pixel size its name and the manifest give; the three earlier icon file names hold the same
bytes as the matching ChemCalc icons. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import hashlib
import json
import pathlib
import re
import struct

from common import SITE

site = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else SITE
HASHES = {
    "favicon.ico": "8c63d0a096abe503b1aff6b4dfc91d2e3ffce1337a8158f89c922cc0009f1d2c",
    "icons/chemcalc-icon.svg": "781e70fe2738691f61aa31ee142edd85aabe89dda2534dae59c23014e8dcf029",
    "icons/chemcalc-icon-full.svg": "70547a778d0c0c20d066efae297bd0f2ec708a2af0c4ac36aac9aec206ec4f01",
    "icons/chemcalc-icon-32.png": "c0f4f3f5d86236230ec70df85814f5f8d32e018b288689a235eb7956c294e125",
    "icons/chemcalc-icon-192.png": "ca9796ff2515d764334f1385ef9d00e0fcf5c838ecf5c68a69c6e8824a633edb",
    "icons/chemcalc-icon-512.png": "3d410a509f57b0500999e59bc8753535551df0a685f194ff4ac91386094a82ca",
    "icons/chemcalc-icon-maskable-192.png": "8861c110f4d7f23407e6fd4499335d04bd5441b0c9e9c70320eb885809145b2c",
    "icons/chemcalc-icon-maskable-512.png": "4b90fcbd248400903e2b401436cecd7c67abc8be9f1107d283348f1043ebf5e6",
    "icons/chemcalc-apple-touch-icon-180.png": "0eb3fa518c148a5b89848cdd07b1ad6e0146687039f5266a232870fe77b5bdd1",
}
PIXELS = {
    "icons/chemcalc-icon-32.png": 32, "icons/chemcalc-icon-192.png": 192, "icons/chemcalc-icon-512.png": 512,
    "icons/chemcalc-icon-maskable-192.png": 192, "icons/chemcalc-icon-maskable-512.png": 512,
    "icons/chemcalc-apple-touch-icon-180.png": 180,
}
WANTED_LINKS = [
    {"rel": "icon", "href": "/favicon.ico", "sizes": "32x32"},
    {"rel": "icon", "type": "image/svg+xml", "href": "/icons/chemcalc-icon.svg"},
    {"rel": "apple-touch-icon", "href": "/icons/chemcalc-apple-touch-icon-180.png"},
]
WANTED_MANIFEST_ICONS = [
    {"src": "/icons/chemcalc-icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
    {"src": "/icons/chemcalc-icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
    {"src": "/icons/chemcalc-icon-maskable-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable"},
    {"src": "/icons/chemcalc-icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    {"src": "/icons/chemcalc-icon.svg", "sizes": "any", "type": "image/svg+xml"},
]
KEPT_MANIFEST = {"name": "ChemCalc", "short_name": "ChemCalc", "start_url": "/index.html", "display": "standalone",
                 "background_color": "#1c1c1e", "theme_color": "#2c2c2e"}
OLD_ICONS = {
    "icons/icon-180.png": "0eb3fa518c148a5b89848cdd07b1ad6e0146687039f5266a232870fe77b5bdd1",
    "icons/icon-192.png": "ca9796ff2515d764334f1385ef9d00e0fcf5c838ecf5c68a69c6e8824a633edb",
    "icons/icon-512.png": "3d410a509f57b0500999e59bc8753535551df0a685f194ff4ac91386094a82ca",
}
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:600],)))


def icon_links(text):
    """Every <link> in the text whose rel names an icon, as a dict of its attributes."""
    found = []
    for tag in re.findall(r"<link\b[^>]*>", text, re.I):
        attrs = {k.lower(): v for k, v in re.findall(r'([\w-]+)="([^"]*)"', tag)}
        if "icon" in attrs.get("rel", "").lower().split() or "apple-touch-icon" in attrs.get("rel", "").lower().split():
            found.append(attrs)
    return found


def problems(links):
    """What is missing from, or extra in, a list of icon links."""
    missing = [w for w in WANTED_LINKS if not any(all(l.get(k) == v for k, v in w.items()) for l in links)]
    extra = [l for l in links if not any(all(l.get(k) == v for k, v in w.items()) for w in WANTED_LINKS)]
    return {"missing": missing, "extra": extra} if missing or extra else None


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None


def png_size(path):
    data = path.read_bytes()
    return struct.unpack(">II", data[16:24]) if data[:8] == b"\x89PNG\r\n\x1a\n" else None


def ico_sizes(path):
    data = path.read_bytes()
    count = struct.unpack("<H", data[4:6])[0] if data[:4] == b"\x00\x00\x01\x00" else 0
    return sorted((data[6 + 16 * i] or 256) for i in range(count))


pages = {p.name: p.read_text(encoding="utf-8", errors="replace") for p in sorted(site.glob("*.html"))}
carrying = {n: t for n, t in pages.items() if re.search(r'#BeginLibraryItem\s+"/Library/head-common\.lbi"', t)}
bad = {n: problems(icon_links(t)) for n, t in carrying.items()}
bad = {n: p for n, p in bad.items() if p}
check("all %d pages that carry the shared head block link the ChemCalc icons and no other icon" % len(carrying),
      carrying and not bad, dict(list(bad.items())[:3]))
strays = sorted(n for n, t in pages.items() if n not in carrying and icon_links(t))
check("no page outside the shared head block links an icon", not strays, strays)
lbi = (site / "Library" / "head-common.lbi").read_text(encoding="utf-8")
check("the shared head block links the ChemCalc icons and no other icon", not problems(icon_links(lbi)), problems(icon_links(lbi)))

try:
    manifest = json.loads((site / "manifest.json").read_text(encoding="utf-8"))
except (OSError, ValueError) as error:
    manifest = {}
    check("manifest.json parses", False, error)
else:
    check("manifest.json parses", True)
check("manifest.json keeps its name, start address, display and colours",
      all(manifest.get(k) == v for k, v in KEPT_MANIFEST.items()), {k: manifest.get(k) for k in KEPT_MANIFEST})
check("manifest.json lists exactly the five ChemCalc icons with their sizes, types and purposes",
      manifest.get("icons") == WANTED_MANIFEST_ICONS, manifest.get("icons"))

named = set(HASHES)
named |= {l["href"].lstrip("/") for t in list(carrying.values()) + [lbi] for l in icon_links(t) if l.get("href")}
named |= {i.get("src", "").lstrip("/") for i in manifest.get("icons", [])}
missing = sorted(n for n in named if not (site / n).is_file())
check("every icon file named by a page, the shared head block or the manifest exists (%d files)" % len(named), not missing, missing)
wrong = {n: sha256(site / n) for n, want in HASHES.items() if sha256(site / n) != want}
check("each of the %d ChemCalc icon files has its recorded SHA-256" % len(HASHES), not wrong, wrong)
sizes = {n: png_size(site / n) for n in PIXELS if (site / n).is_file()}
check("each ChemCalc png is as many pixels square as its name says",
      all(sizes.get(n) == (px, px) for n, px in PIXELS.items()), sizes)
check("favicon.ico holds 16, 32 and 48 px images", (site / "favicon.ico").is_file() and ico_sizes(site / "favicon.ico") == [16, 32, 48],
      ico_sizes(site / "favicon.ico") if (site / "favicon.ico").is_file() else "missing")
check("the earlier icon file names exist and hold the ChemCalc icons they now stand for (%d files)" % len(OLD_ICONS),
      all((site / n).is_file() for n in OLD_ICONS) and all(sha256(site / n) == want for n, want in OLD_ICONS.items()),
      {n: sha256(site / n) for n, want in OLD_ICONS.items() if sha256(site / n) != want})

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
