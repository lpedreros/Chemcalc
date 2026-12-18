"""Checks the 403 rules in .htaccess and testing/.htaccess against file paths, without a server.

    python tools/verify/htaccess_check.py [repo root]

Each RewriteRule that ends in F is applied to a path as the server applies it: relative to the folder that
holds the .htaccess file, ignoring case when the rule has NC. Each FilesMatch block that sets Cache-Control is applied
to file names the same way: manifest.json gets "no-cache, must-revalidate" from one rule that matches no other public
file, and the rules for pages, scripts, styles and images keep their values. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parents[2])

BLOCKED = [
    "zz-probe-missing.py", "zz-probe-missing.PY", "zz-probe-missing.sql", "zz-probe-missing.csv",
    "zz-probe-missing.lbi", "zz-probe-missing.md", "zz-probe-missing.ts", "zz-probe-missing.yml",
    "images/Fiberglass cloth weaves.ai", "Nav header.lbi", "Library/Footer.lbi",
    "LICENSE", "CNAME", "requirements.txt", "package.json", "package-lock.json",
    ".ftp-deploy-sync-state.json", "_notes/x.xml",
]
PUBLIC = [
    "robots.txt", "ads.txt", "llms.txt", "sitemap.xml", "manifest.json", "affiliate_links.json", "default.php",
    "vendor/supabase-js/LICENSE", "vendor/qrcodejs@06c7a5e/LICENSE", ".well-known/x", "index.html",
]
# file kinds a visitor's browser loads
WEB = re.compile(r"\.(html?|js|css|json|xml|txt|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|php|pdf)$", re.I)

results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (detail,)))


def read(path):
    return (ROOT / path).read_text(encoding="utf-8").replace("\r\n", "\n")


def forbidding_rules(text):
    rules = []
    for line in text.split("\n"):
        m = re.match(r'\s*RewriteRule\s+"([^"]*)"\s+-\s+\[([^\]]*)\]\s*$', line)
        if m and "F" in m.group(2).split(","):
            rules.append(re.compile(m.group(1), re.I if "NC" in m.group(2).split(",") else 0))
    return rules


def blocked(rules, path):
    return any(r.search(path) for r in rules)


def cache_rules(text):
    """[(compiled file-name pattern, Cache-Control value)] for every FilesMatch block that sets Cache-Control."""
    rules = []
    for pattern, body in re.findall(r'<FilesMatch\s+"([^"]*)"\s*>(.*?)</FilesMatch>', text, re.S):
        m = re.search(r'Header\s+set\s+Cache-Control\s+"([^"]*)"', body)
        if m:
            rules.append((re.compile(pattern), m.group(1)))
    return rules


def cache_values(rules, name):
    """The Cache-Control values the rules give a file of that name."""
    return [value for pattern, value in rules if pattern.search(name)]


tracked = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8").stdout.split("\0")

for name, prefix in ((".htaccess", ""), ("testing/.htaccess", "testing/")):
    rules = forbidding_rules(read(name))
    missed = [p for p in BLOCKED if not blocked(rules, p)]
    check("%s returns 403 for source, tool and build files" % name, not missed, missed)
    wrong = [p for p in PUBLIC if blocked(rules, p)]
    check("%s leaves the public files reachable" % name, not wrong, wrong)
    files = [f[len(prefix):] for f in tracked if f.startswith(prefix) and WEB.search(f)]
    held = [f for f in files if blocked(rules, f) and f.rsplit("/", 1)[-1] not in ("package.json", "package-lock.json", "requirements.txt")]
    check("%s blocks no tracked page, script, style, image, font or data file" % name, files and not held, held[:10])
    loose = [ln for ln in read(name).split("\n") if "#" in ln and not ln.lstrip().startswith("#")]
    check("%s keeps every comment on its own line" % name, not loose, loose)
    cache = cache_rules(read(name))
    check("%s sends manifest.json with Cache-Control: no-cache, must-revalidate, from one rule" % name,
          cache_values(cache, "manifest.json") == ["no-cache, must-revalidate"], cache_values(cache, "manifest.json"))
    others = sorted({f.rsplit("/", 1)[-1] for f in files} | {p.rsplit("/", 1)[-1] for p in PUBLIC})
    shared = [n for n in others if n != "manifest.json" and any(p.search("manifest.json") and p.search(n) for p, _ in cache)]
    check("%s's manifest.json rule matches no other public file" % name, not shared, shared)
    check("%s keeps the Cache-Control values of pages, scripts, styles and images" % name,
          [cache_values(cache, n) for n in ("index.html", "chatbot.js", "style.css", "logo.png", "a.svg", "favicon.ico")]
          == [["no-cache, no-store, must-revalidate"], ["no-cache, must-revalidate"], ["no-cache, must-revalidate"],
              ["public, max-age=2592000"], ["public, max-age=2592000"], ["public, max-age=2592000"]],
          [cache_values(cache, n) for n in ("index.html", "chatbot.js", "style.css", "logo.png", "a.svg", "favicon.ico")])

root_lines, staging_lines = read(".htaccess").rstrip("\n").split("\n"), read("testing/.htaccess").rstrip("\n").split("\n")
extra = staging_lines[len(root_lines):]
check("testing/.htaccess is .htaccess followed by the staging noindex block only",
      staging_lines[:len(root_lines)] == root_lines
      and [ln.strip().split()[0] for ln in extra if ln.strip() and not ln.startswith("#")]
      == ["<IfModule", "SetEnvIfNoCase", "SetEnvIf", "Header", "</IfModule>"], extra)

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
