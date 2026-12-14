"""Checks the third-party libraries chemcalc.co hosts itself under testing/vendor/.

    1  testing/vendor/ holds exactly the recorded files, with no version-named supabase-js@ folder
    2  testing/vendor/supabase-js/supabase.js and LICENSE are the files of the npm package for the version in package.json
       (so a Dependabot pull request, which changes only package.json, fails here until the new files are copied in)
    3  no page, library item or script under testing/ loads supabase-js or qrcodejs from another site, every Supabase
       script tag names /vendor/supabase-js/supabase.js, and every /vendor/ address they use points at a file that exists
    4  .github/dependabot.yml still watches package.json and opens its pull requests against clear-testing

    python tools/verify/vendor_check.py          exit code 0 only if every check passes

CHEMCALC_ROOT points it at another copy of the repository (used to show that a check fails). Stdlib only, no network.
"""
import hashlib, json, os, re, sys
from pathlib import Path

ROOT = Path(os.environ.get("CHEMCALC_ROOT") or Path(__file__).resolve().parents[2])
SITE = ROOT / "testing"
VENDOR = SITE / "vendor"

# npm @supabase/supabase-js, dist/umd/supabase.js and LICENSE as published, by version. Taking a Dependabot update adds
# the new version's two hashes here (see README.md, "How to take a Dependabot update").
SUPABASE = {
    "2.120.0": {"supabase.js": "41d8bb734a812c41b876a55beb410fe817b5f3910effa2c0cae5199efdd1e474",
                "LICENSE": "334dd6820e2eaeab2064e7c59001b810566728a28a41a7c1dbf69bbee17d0936"},
}
SUPABASE_SRC = "/vendor/supabase-js/supabase.js"
# github.com/davidshimjs/qrcodejs at commit 06c7a5e134f116402699f03cda5819e10a0e5787
QRCODE = {
    "qrcodejs@06c7a5e/qrcode.min.js": "c541ef06327885a8415bca8df6071e14189b4855336def4f36db54bde8484f36",
    "qrcodejs@06c7a5e/LICENSE": "aaa1f349028a59432eb00222b8ddfe4d2ccebdce04cf8348dcb8d41b7068107b",
}

passed = failed = 0


def check(name, ok, detail=""):
    global passed, failed
    passed, failed = passed + bool(ok), failed + (not ok)
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok or not detail else " -- " + str(detail)))


def main():
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    pinned = package.get("dependencies", {}).get("@supabase/supabase-js", "")
    check("package.json pins @supabase/supabase-js to an exact version", re.fullmatch(r"\d+\.\d+\.\d+", pinned), pinned)
    check("the npm package's hashes are recorded for that version", pinned in SUPABASE, "add %s to SUPABASE" % pinned)
    expected = dict(QRCODE, **{"supabase-js/%s" % f: h for f, h in SUPABASE.get(pinned, {"supabase.js": "", "LICENSE": ""}).items()})

    present = sorted(p.relative_to(VENDOR).as_posix() for p in VENDOR.rglob("*") if p.is_file())
    check("testing/vendor holds exactly the recorded files", present == sorted(expected),
          {"not recorded": sorted(set(present) - set(expected)), "missing": sorted(set(expected) - set(present))})
    old = sorted(p.name for p in VENDOR.glob("supabase-js@*"))
    check("no version-named supabase-js@ folder remains under testing/vendor", not old, old)
    for rel, want in sorted(expected.items()):
        path = VENDOR / rel
        data = path.read_bytes() if path.is_file() else b""
        # A licence text has no line-ending rule in .gitattributes, so a Windows checkout may give it CRLF; scripts must be exact.
        if rel.endswith("/LICENSE"):
            data = data.replace(b"\r\n", b"\n")
        got = hashlib.sha256(data).hexdigest()
        check("%s has the recorded SHA-256" % rel, got == want, got)

    outside, broken, loaders, supabase = [], [], 0, {}
    for path in sorted(SITE.rglob("*")):
        if not path.is_file() or path.suffix not in (".html", ".lbi", ".js") or VENDOR in path.parents:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        rel = path.relative_to(SITE).as_posix()
        for url in re.findall(r"""["'`]((?:https?:)?//[^"'`\s<>]*(?:supabase-js|qrcodejs|qrcode(?:\.min)?\.js)[^"'`\s<>]*)""", text):
            outside.append("%s -> %s" % (rel, url))
        for url in re.findall(r"""<script\b[^>]*\bsrc=["']([^"']*(?:supabase-js[^"']*|/supabase(?:\.min)?\.js(?:\?[^"']*)?))["']""", text):
            supabase.setdefault(url, []).append(rel)
        for url in re.findall(r"""<script\b[^>]*\bsrc=["'](/vendor/[^"'?#]+)""", text):
            loaders += 1
            if not (SITE / url.lstrip("/")).is_file():
                broken.append("%s -> %s" % (rel, url))
    check("no page, library item or script under testing/ loads supabase-js or qrcodejs from another site", not outside, outside)
    check("every /vendor/ script address points at a file that exists (%d found)" % loaders, loaders > 0 and not broken, broken)
    pages = supabase.get(SUPABASE_SRC, [])
    check("head-common.lbi and every page name %s and no other path (%d files)" % (SUPABASE_SRC, len(pages)),
          list(supabase) == [SUPABASE_SRC] and "Library/head-common.lbi" in pages, {u: v[:3] for u, v in supabase.items()})

    config = ROOT / ".github" / "dependabot.yml"
    lines = [line.strip() for line in config.read_text(encoding="utf-8").splitlines()] if config.is_file() else []
    missing = [want for want in ('- package-ecosystem: "npm"', 'directory: "/"', 'target-branch: "clear-testing"') if want not in lines]
    check("Dependabot watches package.json and targets clear-testing", not missing, "missing %s" % missing)

    print("\n%d of %d checks passed" % (passed, passed + failed))
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
