"""Checks the 403 rules and the www redirect in .htaccess and testing/.htaccess, without a server.

    python tools/verify/htaccess_check.py [repo root]

Each RewriteRule that ends in F is applied to a path as the server applies it: relative to the folder that
holds the .htaccess file, ignoring case when the rule has NC. Each FilesMatch block that sets Cache-Control is applied
to file names the same way: manifest.json gets "no-cache, must-revalidate" from one rule that matches no other public
file, and the rules for pages, scripts, styles and images keep their values.

The redirect is checked by applying the lines of the mod_rewrite block, in order, to a host, a path and a query string:
www.chemcalc.co gets a 301 to the same address on https://chemcalc.co except under /.well-known/, and every other host
gets the 403 answers and nothing else. A line the check does not understand fails it. Exit code 0 only if every check
passes.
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
    "images/zz-probe-missing.ai", "Nav header.lbi", "Library/Footer.lbi",
    "LICENSE", "CNAME", "requirements.txt", "package.json", "package-lock.json",
    ".ftp-deploy-sync-state.json", "_notes/x.xml",
]
PUBLIC = [
    "robots.txt", "ads.txt", "llms.txt", "sitemap.xml", "manifest.json", "affiliate_links.json",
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


def rewrite_directives(text):
    """[(name, arguments, flags)] for the lines of the mod_rewrite block, in order."""
    directives, inside = [], False
    for line in (ln.strip() for ln in text.split("\n")):
        if line.startswith("<IfModule mod_rewrite"):
            inside = True
        elif line == "</IfModule>":
            inside = False
        elif line.startswith(("Rewrite", "Redirect")) and not inside:
            raise ValueError("outside the mod_rewrite block: " + line)
        elif inside and line and not line.startswith("#"):
            name, _, rest = line.partition(" ")
            args = [quoted or bare for quoted, bare in re.findall(r'"([^"]*)"|(\S+)', rest)]
            flags = args.pop()[1:-1].split(",") if args and re.match(r"\[.*\]$", args[-1]) else []
            directives.append((name, args, flags))
    return directives


def answer(text, host, path, query="", folder="/"):
    """What the rewrite lines of the .htaccess file in `folder` do with a request:
    (301, address), (403, None) or (200, None)."""
    values = {"HTTP_HOST": host, "REQUEST_URI": path}

    def expand(value):
        return re.sub(r"%\{([A-Z_]+)\}", lambda m: values[m.group(1)], value)

    def holds(test, pattern, flags):
        negated = pattern.startswith("!")
        found = re.search(pattern[1:] if negated else pattern, expand(test), re.I if "NC" in flags else 0)
        return bool(found) != negated

    conditions = []
    for name, args, flags in rewrite_directives(text):
        if name == "RewriteEngine" and args == ["On"]:
            continue
        if name == "RewriteCond" and len(args) == 2 and set(flags) <= {"NC"}:
            conditions.append((args[0], args[1], flags))
            continue
        if name != "RewriteRule" or len(args) != 2 or not set(flags) <= {"NC", "F", "L", "R=301"}:
            raise ValueError("not understood: %s %s %s" % (name, args, flags))
        applies = bool(re.search(args[0], path[len(folder):], re.I if "NC" in flags else 0))
        applies = applies and all(holds(*condition) for condition in conditions)
        conditions = []
        if not applies:
            continue
        if "F" in flags:
            return 403, None
        if "R=301" in flags:
            return 301, expand(args[1]) + ("?" + query if query else "")
        raise ValueError("a rule with no answer: %s %s" % (args, flags))
    return 200, None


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
    held = [f for f in files if blocked(rules, f) and f.rsplit("/", 1)[-1] not in ("package.json", "package-lock.json")]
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

TO = "https://chemcalc.co"
OTHER_HOSTS = ["chemcalc.co", "chemcalc.co:443", "testing.chemcalc.co", "www.testing.chemcalc.co",
               "www.chemcalc.co.uk", "wwwxchemcalc.co", "localhost"]
WWW_SPELLINGS = ["WWW.CHEMCALC.CO", "Www.ChemCalc.co", "www.chemcalc.co:443", "www.chemcalc.co."]

# testing/.htaccess is read for testing.chemcalc.co, where its folder is "/", and for the /testing/ path of the main site
for name, folder in ((".htaccess", "/"), ("testing/.htaccess", "/"), ("testing/.htaccess", "/testing/")):
    text = read(name)
    label = "%s in %s" % (name, folder)

    def ask(host, rest, query=""):
        return answer(text, host, folder + rest, query, folder)

    wrong = [(rest, query, got) for rest, query in (("", ""), ("estimate.html", ""), ("vendor/lettering-fonts/", ""),
                                                    ("estimate.html", "upgrade=success&a=1%262"), ("", "ref=a+b"))
             for got in [ask("www.chemcalc.co", rest, query)]
             if got != (301, TO + folder + rest + ("?" + query if query else ""))]
    check("%s: www gets a 301 to the same page, folder and query string on https://chemcalc.co" % label, not wrong, wrong)
    wrong = [p for p in BLOCKED if ask("www.chemcalc.co", p) != (301, TO + folder + p)]
    check("%s: www gets the 301 for a blocked file name too" % label, not wrong, wrong)
    wrong = [h for h in WWW_SPELLINGS if ask(h, "estimate.html") != (301, TO + folder + "estimate.html")]
    check("%s: the www host name counts in any letter case, with a port and with a final dot" % label, not wrong, wrong)
    if folder == "/":
        kept = [".well-known/x", ".well-known/acme-challenge/token", ".well-known/pki-validation/file.txt"]
        wrong = [p for p in kept if ask("www.chemcalc.co", p) != (200, None)]
        near = ask("www.chemcalc.co", ".well-known-x/y")
        check("%s: www is not redirected under /.well-known/, and only there" % label,
              not wrong and near == (301, TO + "/.well-known-x/y"), (wrong, near))
    wrong = [(h, p, got) for h in OTHER_HOSTS for paths, code in ((PUBLIC, 200), (BLOCKED, 403)) for p in paths
             for got in [ask(h, p, "a=1")] if got != (code, None)]
    check("%s: every other host gets no redirect and the same 403 answers" % label, not wrong, wrong[:5])

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
