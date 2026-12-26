"""Keeps comments to one job: saying what the code does.

It fails on a comment, in the site's pages, scripts and styles and in the tools, that holds a person's or agent's name, a
date, a commit-like hex string, a work-item label, a hand-off word, wording about the code's past, wording that gives a
reason, or that looks like commented-out code. SAMPLES are checked on every run.

Scanned: the files git tracks, and new files it does not yet track and does not ignore.
Not counted: the comments that are working parts (library and compare-page markers, licence notices, tool directives).
Not scanned: testing/vendor, the held files (testing/products.html, testing/email-results.js), testing/chatbot_api.py.
supabase/functions is scanned and reported as known leftovers; it never fails the check.

    python tools/verify/comment_rule_check.py            exit code 0 only if no scanned file has a comment that breaks the rule
    python tools/verify/comment_rule_check.py --list     also print every flagged comment in supabase/functions

CHEMCALC_ROOT points it at another copy of the repository. Stdlib only.
"""
import sys
sys.dont_write_bytecode = True
import ast, html.parser, io, os, re, subprocess, sys, tokenize
from pathlib import Path

ROOT = Path(os.environ.get("CHEMCALC_ROOT") or Path(__file__).resolve().parents[2])

SCOPE = re.compile(r"^(testing/[^/]+\.(html|js|css)|testing/Library/[^/]+\.lbi|testing/sync_library\.py|tools/.*\.(py|mjs|js|html|css))$")
SKIP = re.compile(r"^testing/(products\.html|email-results\.js)$")
LEFTOVERS = re.compile(r"^supabase/functions/.*\.(ts|js|mjs)$")

KEPT = re.compile(
    r"^\s*(#(Begin|End)LibraryItem\b|#(Begin|End)(Editable|Template)\b|InstanceBegin|InstanceEnd|/?cmp-prerender:|FREE USER CONTENT\b)"
    r"|^!|@license|@preserve|@cc_on|\beslint\b|\bjshint\b|\bistanbul\b|\bc8 ignore\b|prettier-ignore|@ts-|[#@]\s*sourceMappingURL|[#@]\s*sourceURL"
    r"|^#!|coding[:=]\s*[-\w.]+|^\s*#\s*(noqa|type:|pragma|pylint|mypy|fmt:|isort|ruff)")

NAMES = re.compile(r"\b(Leo|Leonardo|Atlas|Sentinel|Forge|Claude|Anthropic|Cowork)\b")
MONTHS = r"(Jan(uary)?|Feb(ruary)?|Mar(ch)?|Apr(il)?|May|June?|July?|Aug(ust)?|Sept?(ember)?|Oct(ober)?|Nov(ember)?|Dec(ember)?)"
DATE = re.compile(r"\b20[12]\d-\d\d-\d\d\b|\b\d{1,2}/\d{1,2}/(20)?[12]\d\b|\b" + MONTHS + r"\.? \d{1,2}(st|nd|rd|th)?\b|\b20[12]\d\b")
HEX = re.compile(r"\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b")
ITEM = re.compile(r"\b(?!(?:H[1-6]|A4|S3|E2E|B2B|B2C|UTF-8|X-98)\b)[A-Z]{1,2}-?\d{1,2}[a-z]?\b")
BATCH = re.compile(r"\b(dispatch|batch|stage \d|phase \d|round \d)\b", re.I)
# HISTORY matches wording about earlier code, and REASON wording that gives one. The past tense counts only beside a verb of change.
HISTORY = re.compile(r"\b(previously|formerly|originally|no longer|anymore|used to be|(it|this|that|they|we) used to"
                     r"|(was|were|has been|have been) (changed|removed|replaced|added|moved|renamed|introduced|deleted|dropped|rewritten|refactored)"
                     r"|we (changed|removed|replaced|added|moved|renamed)|the old (code|way|behaviou?r|approach|implementation))\b", re.I)
REASON = re.compile(r"\b(because|so that|in order to|due to|for this reason|the reason is|that is why|which is why)\b", re.I)
CODEISH_LINE = re.compile(
    r"^\s*(var|let|const|function|async function|if \(|for \(|while \(|switch \(|return\b.*;|import\b.*['\"];?|export\b|def \w+\(|class \w+.*:|elif\b|else:|try:|except\b|print\(|await\b|document\.|window\.|console\.)"
    r"|^\s*[\w.$\[\]'\"]+\s*(=|\+=|-=|\|\|=)[^=].*;\s*$|^\s*[\w.$]+\([^)]*\);?\s*$|^\s*[})\]]+[;,]?\s*$|^\s*[\w.$]+(\([^)]*\))?\s*\{\s*$|^\s*[\w-]+\s*:\s*[^:]+;\s*$")
TAGISH = re.compile(r"<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^<>]*)?\/?>")


# ---- comment scanners: each returns [(line, text)] ----

def _line_of(text, offset):
    return text.count("\n", 0, offset) + 1


def scan_js(text, base_line=1):
    out, n = [], len(text)
    REGEX_AFTER = set("(,=:[!&|?{};+-*%<>~^")
    WORD_BEFORE_REGEX = {"return", "typeof", "case", "delete", "void", "throw", "new", "in", "of", "instanceof", "else", "do", "yield", "await"}

    def string(i, quote):
        i += 1
        while i < n and text[i] != quote:
            i += 2 if text[i] == "\\" else 1
        return i + 1

    def regex(i):
        i += 1; in_class = False
        while i < n:
            c = text[i]
            if c == "\\": i += 2; continue
            if c == "[": in_class = True
            elif c == "]": in_class = False
            elif c == "/" and not in_class: break
            elif c == "\n": break
            i += 1
        i += 1
        while i < n and (text[i].isalnum() or text[i] == "_"): i += 1
        return i

    def template(i):
        i += 1
        while i < n:
            c = text[i]
            if c == "\\": i += 2; continue
            if c == "`": return i + 1
            if c == "$" and text[i + 1:i + 2] == "{":
                i = code(i + 2, True); continue
            i += 1
        return i

    def code(i, until_brace):
        depth, prev, word = 0, "", ""
        while i < n:
            c = text[i]
            if c == "/" and text[i + 1:i + 2] == "/":
                j = text.find("\n", i); j = n if j == -1 else j
                out.append((base_line + _line_of(text, i) - 1, text[i + 2:j])); i = j; continue
            if c == "/" and text[i + 1:i + 2] == "*":
                j = text.find("*/", i + 2); j = n if j == -1 else j
                out.append((base_line + _line_of(text, i) - 1, text[i + 2:j])); i = j + 2; continue
            if c in "'\"":
                i = string(i, c); prev, word = "x", ""; continue
            if c == "`":
                i = template(i); prev, word = "x", ""; continue
            if c == "/":
                if prev == "" or prev in REGEX_AFTER or word in WORD_BEFORE_REGEX:
                    i = regex(i); prev, word = "x", ""; continue
                prev, word = "/", ""; i += 1; continue
            if until_brace:
                if c == "{": depth += 1
                elif c == "}":
                    if depth == 0: return i + 1
                    depth -= 1
            if c.isalnum() or c in "_$":
                j = i
                while j < n and (text[j].isalnum() or text[j] in "_$"): j += 1
                word = text[i:j]; prev = "x"; i = j; continue
            if not c.isspace(): prev, word = c, ""
            i += 1
        return i

    if text.startswith("#!"):
        pass
    code(0, False)
    return out


def scan_css(text, base_line=1):
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == "/" and text[i + 1:i + 2] == "*":
            j = text.find("*/", i + 2); j = n if j == -1 else j
            out.append((base_line + _line_of(text, i) - 1, text[i + 2:j])); i = j + 2; continue
        if c in "'\"":
            i += 1
            while i < n and text[i] != c:
                i += 2 if text[i] == "\\" else 1
            i += 1; continue
        i += 1
    return out


class _Html(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out, self.cur, self.buf, self.start = [], None, [], 1

    def handle_comment(self, data):
        self.out.append((self.getpos()[0], data))

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.cur, self.buf, self.start = tag, [], self.getpos()[0]
            self.type = dict(attrs).get("type") or ""

    def handle_data(self, data):
        if self.cur: self.buf.append(data)

    def handle_endtag(self, tag):
        if self.cur == tag:
            body = "".join(self.buf)
            if tag == "style": self.out.extend(scan_css(body, self.start))
            elif not self.type or "javascript" in self.type or self.type == "module": self.out.extend(scan_js(body, self.start))
            self.cur = None


def scan_html(text):
    p = _Html(); p.feed(text); p.close()
    return p.out


def scan_py(text):
    out = []
    for tok in tokenize.generate_tokens(io.StringIO(text).readline):
        if tok.type == tokenize.COMMENT:
            out.append((tok.start[0], tok.string[1:]))
    try:
        tree = ast.parse(text)
        for node in ast.walk(tree):
            if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                b = node.body
                if b and isinstance(b[0], ast.Expr) and isinstance(b[0].value, ast.Constant) and isinstance(b[0].value.value, str):
                    out.append((b[0].lineno, b[0].value.value))
    except SyntaxError:
        pass
    return out


def comments_of(path, text):
    ext = path.rsplit(".", 1)[-1].lower()
    if ext in ("js", "mjs", "ts"): return scan_js(text), "js"
    if ext == "css": return scan_css(text), "css"
    if ext in ("html", "lbi"): return scan_html(text), "html"
    if ext == "py": return scan_py(text), "py"
    return [], ext


# ---- the rule ----

def problems(body, kind):
    """The reasons this comment breaks the rule (empty when it is fine or when it is a kept working comment)."""
    if KEPT.search(body):
        return []
    why = []
    if NAMES.search(body): why.append("a person or agent name")
    if DATE.search(body): why.append("a date")
    if HEX.search(body): why.append("a commit-like hex string")
    if ITEM.search(body): why.append("an item code")
    if BATCH.search(body): why.append("a dispatch or batch word")
    flat = " ".join(body.split())
    if HISTORY.search(flat): why.append("history of the code")
    if REASON.search(flat): why.append("a reason")
    lines = [l for l in body.split("\n") if l.strip()]
    if kind == "html":
        if TAGISH.search(body): why.append("markup (commented-out code)")
    elif lines:
        looks = [l for l in lines if CODEISH_LINE.match(l)]
        if kind == "css":
            looks = [l for l in lines if re.match(r"^\s*[\w-]+\s*:\s*[^;{}]+;\s*$", l) or re.match(r"^\s*[^{}]*\{\s*$", l) or re.match(r"^\s*\}\s*$", l)]
        if looks and (len(lines) == 1 or len(looks) * 2 >= len(lines)):
            why.append("commented-out code")
    return why


# comment text, and whether it breaks the rule
SAMPLES = [
    ("This was previously a table because printing needed it", True),
    ("The total was added to the header", True),
    ("The panel used to be on the left", True),
    ("This used to call the server", True),
    ("Rounded up so that the order covers the job", True),
    ("Kept in order to match the printout", True),
    ("The row is no longer drawn here", True),
    ("The button stays fixed at the bottom of the screen", False),
    ("Density table, used to convert volume to weight", False),
    ("The product the field was last reset for", False),
    ("Leaves the card as it was after a failed upload", False),
    ("True if the row was updated", False),
    ("Each rejection carries the reason as a code", False),
]


def sample_failures():
    return ["%s: %r" % ("missed" if wanted else "false alarm", text) for text, wanted in SAMPLES if bool(problems(text, "js")) != wanted]


def files(pattern):
    try:
        # the files git tracks, and the new ones it does not ignore
        out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split("\n")
    except Exception:
        out = [str(p.relative_to(ROOT)).replace(os.sep, "/") for p in ROOT.rglob("*") if p.is_file() and ".git" not in p.parts]
    return sorted({f for f in out if f and pattern.match(f)})


def scan(paths):
    found, total = [], 0
    for rel in paths:
        text = (ROOT / rel).read_text(encoding="utf-8", errors="replace")
        items, kind = comments_of(rel, text)
        total += len(items)
        for line, body in items:
            why = problems(body, kind)
            if why:
                found.append((rel, line, why, " ".join(body.split())[:110]))
    return found, total


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    paths = [f for f in files(SCOPE) if not SKIP.match(f) and (ROOT / f).exists()]
    found, total = scan(paths)
    for rel, line, why, body in found:
        print("FAIL  %s:%d  %s: %s" % (rel, line, " and ".join(why), body))
    wrong = sample_failures()
    for text in wrong:
        print("FAIL  sample %s" % text)
    print("%d of %d samples judged correctly" % (len(SAMPLES) - len(wrong), len(SAMPLES)))
    print("%d comments in %d files, %d break the rule" % (total, len(paths), len(found)))
    left, left_total = scan([f for f in files(LEFTOVERS) if (ROOT / f).exists()])
    print("known leftovers in supabase/functions (not a failure): %d of %d comments" % (len(left), left_total))
    if "--list" in sys.argv:
        for rel, line, why, body in left:
            print("   %s:%d  %s: %s" % (rel, line, " and ".join(why), body))
    sys.exit(1 if found or wrong else 0)


if __name__ == "__main__":
    main()
