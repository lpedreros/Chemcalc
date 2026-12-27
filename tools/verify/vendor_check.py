"""Checks the third-party libraries chemcalc.co hosts itself under testing/vendor/.

    1  testing/vendor/ holds exactly the recorded files, with no version-named supabase-js@ folder
       (the lettering fonts, their licences and their source note among them, each with its recorded SHA-256)
    2  testing/vendor/supabase-js/supabase.js and LICENSE are the files of the npm package for the version in package.json
    3  no page, library item or script under testing/ loads supabase-js or qrcodejs from another site, every Supabase
       script tag names /vendor/supabase-js/supabase.js, and every /vendor/ address they use points at a file that exists
    4  .github/dependabot.yml still watches package.json and opens its pull requests against clear-testing

    python tools/verify/vendor_check.py          exit code 0 only if every check passes

CHEMCALC_ROOT points it at another copy of the repository. Stdlib only, no network.
"""
import sys
sys.dont_write_bytecode = True
import hashlib, json, os, re, sys
from pathlib import Path

ROOT = Path(os.environ.get("CHEMCALC_ROOT") or Path(__file__).resolve().parents[2])
SITE = ROOT / "testing"
VENDOR = SITE / "vendor"

# npm @supabase/supabase-js, dist/umd/supabase.js and LICENSE as published, by version.
SUPABASE = {
    "2.120.0": {"supabase.js": "41d8bb734a812c41b876a55beb410fe817b5f3910effa2c0cae5199efdd1e474",
                "LICENSE": "334dd6820e2eaeab2064e7c59001b810566728a28a41a7c1dbf69bbee17d0936"},
}
SUPABASE_SRC = "/vendor/supabase-js/supabase.js"
QRCODE = {
    "qrcodejs@06c7a5e/qrcode.min.js": "c541ef06327885a8415bca8df6071e14189b4855336def4f36db54bde8484f36",
    "qrcodejs@06c7a5e/LICENSE": "aaa1f349028a59432eb00222b8ddfe4d2ccebdce04cf8348dcb8d41b7068107b",
}
# The lettering fonts of lettering.html: (font file, its SHA-256, the SHA-256 of its licence). The licence of name-400.woff2 is
# LICENSE-name.txt.
LETTERING_FONTS = (
    ("alfa-slab-one-400.woff2", "48a110c7fda81f9921a6437e1a813dcea56df5a9f52f778c7b2f2151e36e4f2c",
     "6cb8a5e3f60a5b23d1e5fff9b6fa860f0e5d4055a67bb262497c1e8d8fc13b05"),
    ("anton-400.woff2", "d0fa07ff63dd60cbc0e2f58e29c802dca2a5ae0276c999f59c6111ab7bbaec3b",
     "9267baca92b7a7ce9db6dd9e6cc32c9fe3ddf1ac96e421d5f87c5746b9089d6a"),
    ("archivo-black-400.woff2", "25f33e61cf995abd6be62931cf03bf427286259177b43618cc410ee0157cfd30",
     "4cafdbbd100af37a23805af09b7068e4daafb4516dc3d6d52436f4a9d7b4c0d3"),
    ("bebas-neue-400.woff2", "a7c90c89240c134f7fdd33d40c000ec90b79d675ea53e8cc5a6d423c073de412",
     "66c436339f7490c1a99e4f6a7b8aef5c176676edfd071a31638e7d54c1b0aeda"),
    ("cinzel-900.woff2", "87128561fd042f0283e7b852af5d074154779eff37b9ad8600b331ad0ce4a6b7",
     "f5a242cf68ad6ebd0603b3359a74c593ca080318a681035be5296ba2c6b04ae6"),
    ("great-vibes-400.woff2", "c59dc73d29daf142ef2431f455d21464172374aa750d793a79d608735db2d856",
     "75368fe8ff3eafefaf6d086a8b6c47c5d561bf029c34e2b089607820fc68fead"),
    ("kaushan-script-400.woff2", "addcc80ddcc170ff8c97140ab37ac380ac4e6d0b8fd14e5d107b4cb87ffd778f",
     "ae018242e581cd9d21e40d19f62642fd15c82dc22ac3f523a6db93590f0e33e7"),
    ("lobster-400.woff2", "aed68c73817364906ff95d97be87246d106bd38d5e4397e4866ec831ee22f7ba",
     "73e006e6fc23df5f07e0976d78d49c94aece9ce90cdb2522279a6d79eaa7bbd3"),
    ("oleo-script-700.woff2", "bae37be456f6c4ce883098b5777f99d940beb781832c20fe1824b4ac6f6c854f",
     "51a0bbae56b54cc297de785a731ecf070e498e4db2f616344dd6dbb790878d35"),
    ("oswald-700.woff2", "aae665c75af89ea7cb7d8ccc8b0911ea72267442ebcd84f6e3efa041ad3b3c16",
     "23916cdee678823c3c517c699cb2e043088de0d46c959eeaa168b54bb84534df"),
    ("pacifico-400.woff2", "99ec044ad9040a708e38f90ebd5984ca03fc46afeee26d5c77c4769c66ed89e2",
     "e1b964e3f56697598c46363a8864f0a7b883c86a0c01a9a6a4e90e6949d60ba2"),
    ("pirata-one-400.woff2", "44b3b2295b8458efd2772a35dad4060f7bd6c434b6c39b31181ca9dff2175576",
     "7568e40008b86a1ba3aac261afc4873e78b99cbd39ef33139e74e20b0d02cee1"),
    ("playfair-display-800.woff2", "576ff9c33a472cc36e3975f24811db2234b0a10872939b04c0ba9b915e9c2b3f",
     "c052aafd2a71e90bcee6e69f475029d430a10d548c08ffcae350171f0e9668b1"),
    ("racing-sans-one-400.woff2", "2ff92c8abe7a35962922c54da215d68690f8502463698b1b595bed597b63e3ff",
     "c3922ce3693542517a8fceca4a51c3c78a40ef25528d43fd9775f96b689a6963"),
    ("russo-one-400.woff2", "8a6b754cd3bc5ad2bf0d0308bbd9c1b7f6b4ecdd915982ffedf50ed18fed4a46",
     "e01a0e5a1112dec6cc8b84fa2ee80093125f152671bcd7c321058da3856d9909"),
    ("yellowtail-400.woff2", "78f5413a0d04f3331122d49f10507a6c290afe4d441fc49a968c7779331aedb4",
     "890f8cfa1a7a00c10e651dbf73ac843e2c33d5a30bea7cb9a4c745f44bbff204"),
)
# The same 16 fonts as TrueType files, which the lettering-file Edge Function reads.
LETTERING_TTF = {
    "alfa-slab-one-400.ttf": "63fa9d93f6606ac492b6de9482e472d27a10ea2605e21e933c2520f91abcc394",
    "anton-400.ttf": "56ff0da14df67cbdd38d47bd657c7bb65c3defe2af792472c895c21cb1c4e341",
    "archivo-black-400.ttf": "9c72fc8fe10a927b82635ed7c1dc47c82c4ac4ee2a8a5e8a021d157f110aac4c",
    "bebas-neue-400.ttf": "1551a5e5f8c3288fcb62dd7438525748e3e541d58683911392da95883bcbfa4e",
    "cinzel-900.ttf": "d00b3cc0cfa915ee6aecaf43f5acf8101bbd7efc0067da651d06e2f24cca3100",
    "great-vibes-400.ttf": "e1a777ab06203038c6eeb1aa5ec9b7ef9205482c6f42718ef9ba80e3679160dd",
    "kaushan-script-400.ttf": "46f75197f045872c088a465721ceb9e687ef165f8e2009860926f3c2a24e9353",
    "lobster-400.ttf": "04588a8ae4f462d861a9f697ff1aa732d7d10799b8db0369f22666f7a6b5fc74",
    "oleo-script-700.ttf": "58d78b11b95bccefe5226d370f70418986ea50cd3bdf2ef52eb75977f4b4d7f9",
    "oswald-700.ttf": "cdb27368c62c5197d87b5ca6f06900aada0c6a9905f7df25d0dd995e09e47589",
    "pacifico-400.ttf": "6ea2de9d0eda8e4543405cb3e1b44b6a6d9b81fdf39ac5b6331c2c36f1bad269",
    "pirata-one-400.ttf": "008c5734b9775f330681427bee458c1447c57412fcb3e2ee9c5f3210ce7f10d5",
    "playfair-display-800.ttf": "c54402db0ce21a158d90bbe18afabf630d609e5597c6c2285268e4305b31ee4b",
    "racing-sans-one-400.ttf": "34eb4ab4b1230fc8ae2a0c9d08d0f21f3854e4e48ed580f4055bbeb9d4e0007e",
    "russo-one-400.ttf": "599b20d95ebff4e39cc125cdac17bebc345053bc417d5202dcfc8000f617dac1",
    "yellowtail-400.ttf": "9c34bc6a0b5072a79f62561c8b0e9fb8879209be29765070586b9faca940fd5d",
}
LETTERING = {}
for file, font, licence in LETTERING_FONTS:
    LETTERING["lettering-fonts/" + file] = font
    LETTERING["lettering-fonts/LICENSE-%s.txt" % file.rsplit("-", 1)[0]] = licence
for file, font in LETTERING_TTF.items():
    LETTERING["lettering-fonts/" + file] = font
# The note saying where the lettering fonts came from.
LETTERING["lettering-fonts/SOURCE.txt"] = "0ecbf2fe238671c13680ec748ffd5a6e22e8fedfff34ed350bfab807a9e935e7"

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
    expected = dict(QRCODE, **LETTERING, **{"supabase-js/%s" % f: h for f, h in SUPABASE.get(pinned, {"supabase.js": "", "LICENSE": ""}).items()})

    present = sorted(p.relative_to(VENDOR).as_posix() for p in VENDOR.rglob("*") if p.is_file())
    check("testing/vendor holds exactly the recorded files", present == sorted(expected),
          {"not recorded": sorted(set(present) - set(expected)), "missing": sorted(set(expected) - set(present))})
    old = sorted(p.name for p in VENDOR.glob("supabase-js@*"))
    check("no version-named supabase-js@ folder remains under testing/vendor", not old, old)
    for rel, want in sorted(expected.items()):
        path = VENDOR / rel
        data = path.read_bytes() if path.is_file() else b""
        # a licence text is compared with LF line endings
        if rel.rsplit("/", 1)[-1].startswith("LICENSE"):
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
