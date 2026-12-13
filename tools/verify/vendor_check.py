"""Checks the third-party libraries chemcalc.co hosts itself under testing/vendor/.

    1  every file under testing/vendor/ is one recorded here, and its SHA-256 matches
    2  the version of the hosted Supabase library equals the version in package.json
       (so a Dependabot pull request, which changes only package.json, fails here until the new file is copied in)
    3  no page, library item or script under testing/ loads supabase-js or qrcodejs from another site,
       and every /vendor/ address they use points at a file that exists
    4  .github/dependabot.yml still watches package.json and opens its pull requests against clear-testing

    python tools/verify/vendor_check.py          exit code 0 only if every check passes

CHEMCALC_ROOT points it at another copy of the repository (used to show that a check fails). Stdlib only, no network.
"""
import hashlib, json, os, re, sys
from pathlib import Path

ROOT = Path(os.environ.get("CHEMCALC_ROOT") or Path(__file__).resolve().parents[2])
SITE = ROOT / "testing"
VENDOR = SITE / "vendor"

# The bytes as published. Change these only together with the file itself (see README.md, "Updating a hosted library").
EXPECTED = {
    # npm @supabase/supabase-js 2.118.0, dist/umd/supabase.js and LICENSE
    "supabase-js@2.118.0/supabase.js": "ee3be8de192b97cb1d73d1e95d6b82bb1f6b658c0f97c4ef757fc331996ed3d3",
    "supabase-js@2.118.0/LICENSE": "334dd6820e2eaeab2064e7c59001b810566728a28a41a7c1dbf69bbee17d0936",
    # github.com/davidshimjs/qrcodejs at commit 06c7a5e134f116402699f03cda5819e10a0e5787
    "qrcodejs@06c7a5e/qrcode.min.js": "c541ef06327885a8415bca8df6071e14189b4855336def4f36db54bde8484f36",
    "qrcodejs@06c7a5e/LICENSE": "aaa1f349028a59432eb00222b8ddfe4d2ccebdce04cf8348dcb8d41b7068107b",
}

passed = failed = 0


def check(name, ok, detail=""):
    global passed, failed
    passed, failed = passed + bool(ok), failed + (not ok)
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok or not detail else " -- " + str(detail)))


def main():
    present = sorted(p.relative_to(VENDOR).as_posix() for p in VENDOR.rglob("*") if p.is_file())
    check("testing/vendor holds exactly the recorded files", present == sorted(EXPECTED),
          {"not recorded": sorted(set(present) - set(EXPECTED)), "missing": sorted(set(EXPECTED) - set(present))})
    for rel, want in sorted(EXPECTED.items()):
        path = VENDOR / rel
        data = path.read_bytes() if path.is_file() else b""
        # A licence text has no line-ending rule in .gitattributes, so a Windows checkout may give it CRLF; scripts must be exact.
        if rel.endswith("/LICENSE"):
            data = data.replace(b"\r\n", b"\n")
        got = hashlib.sha256(data).hexdigest()
        check("%s has the recorded SHA-256" % rel, got == want, got)

    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    pinned = package.get("dependencies", {}).get("@supabase/supabase-js", "")
    folders = sorted(p.name.split("@", 1)[1] for p in VENDOR.glob("supabase-js@*") if p.is_dir())
    check("package.json pins @supabase/supabase-js to an exact version", re.fullmatch(r"\d+\.\d+\.\d+", pinned), pinned)
    check("the hosted Supabase folder version equals the version in package.json", folders == [pinned],
          "package.json %s, testing/vendor %s" % (pinned, folders))

    outside, broken, loaders = [], [], 0
    for path in sorted(SITE.rglob("*")):
        if not path.is_file() or path.suffix not in (".html", ".lbi", ".js") or VENDOR in path.parents:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        rel = path.relative_to(SITE).as_posix()
        for url in re.findall(r"""["'`]((?:https?:)?//[^"'`\s<>]*(?:supabase-js|qrcodejs|qrcode(?:\.min)?\.js)[^"'`\s<>]*)""", text):
            outside.append("%s -> %s" % (rel, url))
        for url in re.findall(r"""<script\b[^>]*\bsrc=["'](/vendor/[^"'?#]+)""", text):
            loaders += 1
            if not (SITE / url.lstrip("/")).is_file():
                broken.append("%s -> %s" % (rel, url))
    check("no page, library item or script under testing/ loads supabase-js or qrcodejs from another site", not outside, outside)
    check("every /vendor/ script address points at a file that exists (%d found)" % loaders, loaders > 0 and not broken, broken)

    config = ROOT / ".github" / "dependabot.yml"
    lines = [line.strip() for line in config.read_text(encoding="utf-8").splitlines()] if config.is_file() else []
    missing = [want for want in ('- package-ecosystem: "npm"', 'directory: "/"', 'target-branch: "clear-testing"') if want not in lines]
    check("Dependabot watches package.json and targets clear-testing", not missing, "missing %s" % missing)

    print("\n%d of %d checks passed" % (passed, passed + failed))
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
