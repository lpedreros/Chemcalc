"""Runs every check in tools/verify and every Node suite, and writes the record of the run.

    python tools/verify/full_run.py                   run everything and write tools/verify/last_full_run.md
    python tools/verify/full_run.py --only NAME ...   run the named checks and print their results; nothing is written
    python tools/verify/full_run.py --logs FOLDER     keep each check's full output in FOLDER

The record holds the commit, the date, the environment, one row per check with its result and exit code, every failing
line word for word, the checks that were not run, and the "Known failures" section, which is carried over from the
record already there. CHEMCALC_SITE points the checks that support it at another tree.
"""
import datetime, os, pathlib, platform, re, subprocess, sys, tempfile, time

import save_in_place_check as sip
from common import REPO, SITE

VERIFY = REPO / "tools" / "verify"
RECORD = VERIFY / "last_full_run.md"
PYTHON_CHECKS = """vendor_check help_parity s1_text_check batch_1212_check awlgrip_reducer_check mekp_system_switch_check save_in_place_check
contact_form_check contrast_check batch_1213_check batch_1214_check trello_card_amounts_check supabase_library_check amounts_check
outside_host_check training_page_check affiliate_links_check script_tags_check retry_once_check""".split()
MUTATIONS = "estimate_pdf_mutation logo_import_mutation estimate_logo_mutation estimate_snapshot_client_mutation".split()
PRINT_RULE = r"\.est-container \{ padding-bottom: 0 !important; \}"   # the style.css rule that snapshot_s4 prints without


def commands(temp):
    """[(name, command, folder, extra environment)] in the order they run."""
    py = lambda script, *args: [sys.executable, str(VERIFY / (script + ".py")), *args]
    before_css = pathlib.Path(temp) / "style_without_print_rule.css"
    css = (SITE / "style.css").read_text(encoding="utf-8")
    before_css.write_bytes(re.sub(PRINT_RULE, "", css).encode("utf-8"))
    out = [("sync_library", [sys.executable, "sync_library.py", "--check"], REPO / "testing", {})]
    out += [(name, py(name), REPO, {}) for name in PYTHON_CHECKS]
    out += [("css_" + mode, py("css_checks", mode, *(["--base", "origin/main"] if mode != "inventory" else [])), REPO, {})
            for mode in ("integrity", "dead", "orphans", "inventory")]
    out += [("snapshot_" + mode, py("estimate_snapshot_browser_check", mode), REPO, {"ESTIMATE_CSS_BEFORE": str(before_css)})
            for mode in ("p1", "flow", "s4", "chat", "shrink", "unfixed")]
    out += [("comment_rule_check", py("comment_rule_check"), REPO, {}), ("htaccess_check", py("htaccess_check"), REPO, {}),
            ("build_compare", ["node", "tools/build_compare.mjs", "--check"], REPO, {})]
    out += [("node_" + p.name[:-len(".test.mjs")], ["node", "--test", "tools/verify/" + p.name], REPO, {}) for p in sorted(VERIFY.glob("*.test.mjs"))]
    out += [(name, ["node", "tools/verify/%s.mjs" % name], REPO, {}) for name in MUTATIONS]
    return out


def result_of(name, output):
    lines = [l for l in output.splitlines() if l.strip()]
    if name.startswith("node_"):
        count = lambda word: next((l.split()[-1] for l in lines if l.startswith("ℹ %s " % word)), "?")
        return "pass %s, fail %s" % (count("pass"), count("fail"))
    if name == "sync_library":
        return next((l for l in lines if l.startswith("In sync")), lines[-1] if lines else "")
    if name == "help_parity":
        return "%d pages identical" % sum(": identical" in l for l in lines)
    if name == "comment_rule_check":
        return next((l for l in lines if "break the rule" in l), "")
    return lines[-1].strip()[:150] if lines else ""


def failing(output, code):
    found = list(dict.fromkeys(l.rstrip() for l in output.splitlines() if l.startswith("FAIL") or l.lstrip().startswith("✖ ")))
    return found or ([l.rstrip() for l in output.splitlines() if l.strip()][-5:] if code else [])


def known_failures():
    text = RECORD.read_text(encoding="utf-8") if RECORD.exists() else ""
    return text.split("## Known failures\n", 1)[1].strip() if "## Known failures\n" in text else "None."


def browser_version():
    br = sip.Browser()
    try:
        return br.ev("navigator.userAgent").split(" ")[-1]
    finally:
        br.close()


def git(*args):
    return subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True, encoding="utf-8").stdout.strip()


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    args = sys.argv[1:]
    logs = None
    if "--logs" in args:
        i = args.index("--logs")
        logs = pathlib.Path(args[i + 1]); del args[i:i + 2]
        logs.mkdir(parents=True, exist_ok=True)
    only = args[1:] if args[:1] == ["--only"] else None
    commit = git("rev-parse", "HEAD")
    changed = [l for l in git("status", "--porcelain").splitlines() if "Claude outputs/" not in l and "last_full_run.md" not in l]
    rows, failures, began = [], [], time.time()
    with tempfile.TemporaryDirectory() as temp:
        for name, command, folder, extra in commands(temp):
            if only is not None and name not in only:
                continue
            start = time.time()
            run = subprocess.run(command, cwd=folder, env=dict(os.environ, PYTHONIOENCODING="utf-8", **extra),
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace")
            if logs:
                (logs / (name + ".log")).write_text(run.stdout, encoding="utf-8")
            row = (name, result_of(name, run.stdout), run.returncode, round(time.time() - start))
            rows.append(row)
            print("%s | exit %d | %s | %d s" % (name, row[2], row[1], row[3]), flush=True)
            bad = failing(run.stdout, run.returncode)
            if bad:
                failures.append((name, bad))
                print("\n".join("    " + l for l in bad), flush=True)
    if only is not None:
        sys.exit(1 if any(r[2] for r in rows) else 0)
    skipped = [] if os.environ.get("ESTIMATE_PDF_CORPUS") else ["estimate_pdf_corpus_check.mjs: needs ESTIMATE_PDF_CORPUS, a folder of real request bodies that is not in the repository"]
    text = ["# Last full check run", "",
            "- Commit: `%s`%s" % (commit, " with %d uncommitted change(s)" % len(changed) if changed else ""),
            "- Date: %s" % datetime.date.today().isoformat(),
            "- Environment: %s; headless browser %s; Python %s; Node %s" % (platform.platform(), browser_version(), platform.python_version(),
                                                                       subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip()),
            "- Supabase: browser checks use a fake client or a faked `fetch`; nothing is sent to the project",
            "- Network: on (pages load their libraries from the outside code hosts)",
            "- Duration: %d minutes" % round((time.time() - began) / 60), "",
            "## Results", "", "| Check | Result | Exit | Seconds |", "| --- | --- | --- | --- |"]
    text += ["| %s | %s | %d | %d |" % (n, r.replace("|", "\\|"), c, s) for n, r, c, s in rows]
    text += ["", "## Failing lines", ""]
    text += [part for name, lines in failures for part in ("### " + name, "", "```", *lines, "```", "")] or ["None.", ""]
    text += ["## Not run", ""] + (["- " + s for s in skipped] or ["None."])
    text += ["", "The other files in tools/verify are shared modules, fakes, servers and tools that compare two captures; they check nothing on their own.",
             "", "## Known failures", "", known_failures(), ""]
    RECORD.write_bytes("\n".join(text).encode("utf-8"))
    print("DONE: %d checks, %d with a non-zero exit, record written to %s" % (len(rows), sum(1 for r in rows if r[2]), RECORD.name))


if __name__ == "__main__":
    main()
