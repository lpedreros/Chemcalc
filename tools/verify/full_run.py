"""Runs the checks in tools/verify and every Node suite, and writes the record of a full run.

    python tools/verify/full_run.py                   run everything, one check after another, and write tools/verify/last_full_run.md
    python tools/verify/full_run.py --jobs 3          the same, three checks at a time
    python tools/verify/full_run.py --changed [REV]   run only the checks that read a file changed since REV (default origin/clear-testing) and
                                                      print their results; nothing is written
    python tools/verify/full_run.py --only NAME ...   run the named checks and print their results; nothing is written. It exits with a
                                                      message, and runs nothing, when a name is not a check or no name is given
    python tools/verify/full_run.py --list            print every check name
    python tools/verify/full_run.py --matrix          print every job of .github/workflows/checks.yml with all its checks as a GitHub matrix, and
                                                      run=true; fails when a check is in no job
    python tools/verify/full_run.py --matrix BASE     print only the jobs with a check that --changed BASE picks, each with only those checks;
                                                      run=false when it picks none
    python tools/verify/full_run.py --matrix --runs FILE
                                                      the same, BASE being the nearest commit behind HEAD that a push run of Checks succeeded for,
                                                      from FILE (GitHub's list of runs); every check when there is no such commit
    python tools/verify/full_run.py --write-map      a full run that also rewrites tools/verify/check_inputs.json from what the checks read (with --only, only those checks' entries)
    python tools/verify/full_run.py --logs FOLDER     keep each check's full output in FOLDER

The record holds the commit, the date, the environment, one row per check with its result and exit code, every failing
line word for word, the checks that were not run, and the "Known failures" section, which is carried over from the
record already there. CHEMCALC_SITE points the checks that support it at another tree.

check_inputs.json lists, for each check, the repository files it reads: a path, `dir/**` for everything below a folder, `**` for any
file, `re:EXPRESSION` for the paths it matches, and `+dir/*`, `+**` or `+re:EXPRESSION` for a file added to or removed from that place. --changed runs a check when a changed file matches one of
its entries, or its own entry in check_inputs.json changed. A mutation suite is picked by its line in SUBJECTS instead of its entry, and
a change to one of RUNNER_FILES runs every other check. Every run records what each check read and fails with an `inputs_map` line when
a check read a file its entry does not list or wrote to the repository. With GITHUB_STEP_SUMMARY set, the results are also written there
as a table.
"""
import sys
sys.dont_write_bytecode = True
import concurrent.futures, datetime, json, os, pathlib, platform, re, shutil, subprocess, sys, threading, time

import common
import save_in_place_check as sip
from common import REPO

VERIFY = REPO / "tools" / "verify"
RECORD = VERIFY / "last_full_run.md"
INPUTS = VERIFY / "check_inputs.json"
PYTHON_CHECKS = """vendor_check help_parity s1_text_check batch_1212_check awlgrip_reducer_check mekp_system_switch_check save_in_place_check
contact_form_check contrast_check batch_1213_check batch_1214_check trello_card_amounts_check supabase_library_check upgrade_check amounts_check
outside_host_check training_page_check affiliate_links_check script_tags_check retry_once_check icons_check saved_clients_check checks_dir_check plan_decision_check annotations_check lettering_check""".split()
MUTATIONS = "saved_clients_mutation estimate_pdf_mutation logo_import_mutation estimate_logo_mutation estimate_snapshot_client_mutation".split()
LIMIT = 1e9     # bytes the checks folder may hold when the run ends, snaps/ and frozen/ aside
# What a check reads that its own process does not open: the files it asks git about, and the folders it lists through git.
EXTRA_INPUTS = {
    "comment_rule_check": ["+re:^(testing/[^/]+\\.(html|js|css)|testing/Library/[^/]+\\.lbi|testing/sync_library\\.py|tools/.*\\.(py|mjs|js|html|css)|supabase/functions/.*\\.(ts|js|mjs))$"],
    "htaccess_check": ["+**"],
    "batch_1213_check": ["testing/*.html", "testing/sitemap.xml"],
    "sync_library": ["testing/*.html", "testing/Library/*", "testing/sync_library.py"],
}
CODE_SUFFIXES = (".html", ".js", ".mjs", ".css", ".json", ".py", ".sql", ".lbi", ".xml", ".txt", ".md", ".ts", ".yml", ".htaccess")   # a read of any other file is not compared with the map
# The jobs of .github/workflows/checks.yml, each a few checks that take about as long as the others: {job name: [check names]}.
GITHUB_JOBS = {
    "outside-host": ["outside_host_check"],
    "upgrade": ["upgrade_check"],
    "lettering": ["lettering_check"],
    "saved-clients": ["saved_clients_check", "trello_card_amounts_check", "amounts_check"],
    "snapshot-flow": ["snapshot_flow"],
    "snapshot-s4-shrink": ["snapshot_s4", "snapshot_shrink"],
    "snapshot-p1-chat": ["snapshot_p1", "snapshot_chat"],
    "affiliate-contrast": ["affiliate_links_check", "contrast_check"],
    "batch-1212": ["batch_1212_check", "save_in_place_check", "awlgrip_reducer_check"],
    "supabase-batches": ["supabase_library_check", "batch_1213_check", "batch_1214_check"],
    "pages": ["contact_form_check", "mekp_system_switch_check", "s1_text_check", "snapshot_unfixed"],
    "mutation-saved-clients": ["saved_clients_mutation", "estimate_snapshot_client_mutation"],
    "mutation-estimate-pdf": ["estimate_pdf_mutation"],
    "mutation-logo": ["logo_import_mutation", "estimate_logo_mutation"],
    "static": ["sync_library", "vendor_check", "help_parity", "training_page_check", "script_tags_check", "retry_once_check", "icons_check",
               "css_integrity", "css_dead", "css_orphans", "css_inventory", "comment_rule_check", "htaccess_check", "build_compare", "checks_dir_check", "plan_decision_check", "annotations_check"],
    "node": [],     # every node_* check, added by github_jobs()
}
# Checks that run only on this PC, and why: {check: reason}.
LOCAL_ONLY = {}
# A change to one of these runs every check but the mutation suites.
RUNNER_FILES = (".github/workflows/checks.yml", "tools/verify/full_run.py", "tools/verify/read_trace.mjs", "tools/verify/trace/sitecustomize.py", "tools/verify/common.py")
INPUTS_PATH = "tools/verify/check_inputs.json"
# What picks each mutation suite: the code it breaks on purpose, its own script and the tests it relies on.
_SNAPSHOT_TEST = ["tools/verify/estimate_snapshot_browser_check.py", "tools/verify/save_in_place_check.py", "tools/verify/retry_once.py"]
SUBJECTS = {
    "saved_clients_mutation": [
        "supabase/migrations/proposed/saved_clients/**", "supabase/migrations/proposed/trello_vault/**",
        "testing/clients.js", "testing/estimate.js", "testing/materials_library.js",
        "tools/verify/saved_clients_mutation.mjs", "tools/verify/saved_clients_check.py", "tools/verify/batch_1212_check.py",
        "tools/verify/save_in_place_check.py", "tools/verify/retry_once.py", "tools/verify/checks_dir.mjs"],
    "estimate_pdf_mutation": [
        "supabase/functions/estimate-pdf/handler.ts", "tools/verify/estimate_pdf_mutation.mjs", "tools/verify/estimate_pdf_handler.test.mjs",
        "tools/verify/estimate_pdf_regression.test.mjs", "tools/verify/estimate_pdf_fakes.mjs", "tools/verify/checks_dir.mjs"],
    "logo_import_mutation": [
        "supabase/functions/logo-import/handler.ts", "tools/verify/logo_import_mutation.mjs", "tools/verify/logo_import_handler.test.mjs",
        "tools/verify/logo_import_address.test.mjs", "tools/verify/logo_import_real_fetch.test.mjs", "tools/verify/logo_import_extra.test.mjs",
        "tools/verify/logo_import_fakes.mjs", "tools/verify/checks_dir.mjs"],
    "estimate_logo_mutation": [
        "testing/estimate.js", "testing/trello.js", "testing/auth.js", "tools/verify/estimate_logo_mutation.mjs",
        "tools/verify/estimate_logo_client.test.mjs", "tools/verify/estimate_snapshot_server_accept.test.mjs",
        "tools/verify/estimate_pdf_fakes.mjs", "supabase/functions/estimate-pdf/handler.ts", "tools/verify/checks_dir.mjs", *_SNAPSHOT_TEST],
    "estimate_snapshot_client_mutation": [
        "testing/trello.js", "tools/verify/estimate_snapshot_client_mutation.mjs", "tools/verify/checks_dir.mjs", *_SNAPSHOT_TEST],
}


def commands():
    """[(name, command, folder, extra environment)] in the order they run."""
    py = lambda script, *args: [sys.executable, str(VERIFY / (script + ".py")), *args]
    out = [("sync_library", [sys.executable, "sync_library.py", "--check"], REPO / "testing", {})]
    out += [(name, py(name), REPO, {}) for name in PYTHON_CHECKS]
    out += [("css_" + mode, py("css_checks", mode, *(["--base", "origin/main"] if mode != "inventory" else [])), REPO, {})
            for mode in ("integrity", "dead", "orphans", "inventory")]
    out += [("snapshot_" + mode, py("estimate_snapshot_browser_check", mode), REPO, {}) for mode in ("p1", "flow", "s4", "chat", "shrink", "unfixed")]
    out += [("comment_rule_check", py("comment_rule_check"), REPO, {}), ("htaccess_check", py("htaccess_check"), REPO, {}),
            ("build_compare", ["node", "tools/build_compare.mjs", "--check"], REPO, {})]
    out += [("node_" + p.name[:-len(".test.mjs")], ["node", "--test", "tools/verify/" + p.name], REPO, {}) for p in sorted(VERIFY.glob("*.test.mjs"))]
    out += [("node_saved_clients_rehearsal", ["node", "--test", "supabase/migrations/proposed/saved_clients/test/*.test.mjs"], REPO, {})]
    out += [(name, ["node", "tools/verify/%s.mjs" % name], REPO, {}) for name in MUTATIONS]
    return out


def github_jobs():
    """{job: [checks]} with the node_* checks in the node job; stops when a check is in no job, in two, or is not a check."""
    names = [n for n, *_ in commands()]
    jobs = {job: list(checks) + ([n for n in names if n.startswith("node_")] if job == "node" else []) for job, checks in GITHUB_JOBS.items()}
    placed = [n for checks in jobs.values() for n in checks]
    problems = ["%s is in no job and not in LOCAL_ONLY" % n for n in names if n not in placed and n not in LOCAL_ONLY]
    problems += ["%s is in more than one job, or also in LOCAL_ONLY" % n for n in set(placed) if placed.count(n) > 1 or n in LOCAL_ONLY]
    problems += ["%s is not a check" % n for n in set(placed) | set(LOCAL_ONLY) if n not in names]
    if problems:
        sys.exit("GITHUB_JOBS in tools/verify/full_run.py: " + "; ".join(sorted(problems)))
    return {job: checks for job, checks in jobs.items() if checks}


def matrix(picked=None):
    """The GitHub matrix: every job with all its checks, or, given the picked checks, the jobs that hold one and only those."""
    jobs = github_jobs()
    if picked:
        jobs = {job: [n for n in checks if n in picked] for job, checks in jobs.items()}
    return {"include": [{"name": job, "checks": " ".join(checks)} for job, checks in jobs.items() if checks]}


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


GITHUB_ERROR_LIMIT = 10     # error annotations GitHub shows for one step


def annotation_text(value, in_property=False):
    out = value.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    return out.replace(":", "%3A").replace(",", "%2C") if in_property else out


def github_annotations(failures):
    """The ::error lines for the failing lines of every check, given [(check, [lines])]: all of them when there are at most GITHUB_ERROR_LIMIT,
    else the first GITHUB_ERROR_LIMIT - 1 and one line that counts the rest. Nothing when no check failed."""
    lines = [(name, line) for name, bad in failures for line in bad]
    shown = lines if len(lines) <= GITHUB_ERROR_LIMIT else lines[:GITHUB_ERROR_LIMIT - 1]
    out = ["::error title=%s::%s" % (annotation_text(name, True), annotation_text(line.strip())) for name, line in shown]
    if len(shown) < len(lines):
        out.append("::error title=Checks::%d more failing lines are not shown here; the run summary and the log list all of them" % (len(lines) - len(shown)))
    return out


def known_failures():
    text = RECORD.read_text(encoding="utf-8") if RECORD.exists() else ""
    return text.split("## Known failures\n", 1)[1].strip() if "## Known failures\n" in text else "None."


def last_seconds():
    """{check: seconds it took in the last record}, to start the longest checks first."""
    text = RECORD.read_text(encoding="utf-8") if RECORD.exists() else ""
    return {m[1]: int(m[2]) for m in re.finditer(r"^\| (\w+) \|.*\| (\d+) \|$", text, re.M)}


def browser_version():
    br = sip.Browser()
    try:
        return br.ev("navigator.userAgent").split(" ")[-1]
    finally:
        br.close()


def git(*args):
    return subprocess.run(["git", "--no-optional-locks", *args], cwd=REPO, capture_output=True, text=True, encoding="utf-8").stdout.strip()


def checks_state():
    """What the checks folder holds once every check has ended: (free bytes, leftovers as [(path, bytes)], bytes held, kept bytes, browsers)."""
    common.release()
    left = [(str(p), common.size_of(p)) for p in common.leftovers()]
    held = sum(common.size_of(e) for e in common.CHECKS.iterdir() if e.name not in common.KEPT) if common.CHECKS.is_dir() else 0
    kept = sum(common.size_of(common.CHECKS / k) for k in common.KEPT if (common.CHECKS / k).is_dir())
    return shutil.disk_usage(common.CHECKS).free, left, held, kept, common.check_browsers()


def guard(state, debris):
    """The failing lines for a run that left something behind; prints each."""
    free_after, left, held, kept, browsers = state
    bad = ["left behind: %s, %.1f MB" % (p, n / 1e6) for p, n in left]
    bad += ["%s left files in its temporary folder: %.1f MB" % (name, n / 1e6) for name, n in debris]
    if held > LIMIT:
        bad.append("the checks folder holds %.2f GB after the run (limit %.0f GB)" % (held / 1e9, LIMIT / 1e9))
    if browsers:
        bad.append("check browsers still running: %s" % ", ".join(map(str, browsers)))
    for line in bad:
        print("FAIL  " + line, flush=True)
    return bad


# ---- what each check reads -----------------------------------------------------------------------------------------------

def matches(path, pattern, status="M"):
    """True when path (changed with status A added, D removed or M modified) is named by the pattern."""
    if pattern.startswith("+"):
        return status in "AD" and matches(path, pattern[1:])
    if pattern.startswith("re:"):
        return re.search(pattern[3:], path) is not None
    if pattern == "**":
        return True
    if pattern.endswith("/**"):
        return path.startswith(pattern[:-2])
    if pattern.endswith("/*"):
        return path.startswith(pattern[:-1]) and "/" not in path[len(pattern) - 1:]
    return path == pattern


def covered(path, patterns, status="M"):
    return any(matches(path, p, status) for p in patterns)


def load_inputs():
    return json.loads(INPUTS.read_text(encoding="utf-8"))["checks"] if INPUTS.exists() else None


def script_of(command, folder):
    """The repository path of the file a check runs, or None (a glob of test files is traced as they load)."""
    for arg in command[1:]:
        if arg.startswith("-") or "*" in arg:
            continue
        path = pathlib.Path(arg)
        for base in (folder, REPO):
            found = path if path.is_absolute() else pathlib.Path(base) / path
            if found.is_file():
                try:
                    return found.resolve().relative_to(REPO).as_posix()
                except ValueError:
                    return None
    return None


def read_traces(folder):
    """{check: {"read": set, "listed": set, "written": set}} from the files the checks wrote into folder."""
    found = {}
    for f in pathlib.Path(folder).glob("*.json"):
        data = json.loads(f.read_text(encoding="utf-8"))
        into = found.setdefault(data["check"], {"read": set(), "listed": set(), "written": set()})
        for kind in into:
            into[kind].update(data[kind])
    return found


def entries_from(trace, name, script):
    """The map entry for one check: its script, the files it read, `+dir/*` for each folder it listed, and the entries of EXTRA_INPUTS."""
    reads = {f for f in trace["read"] | trace["written"] if f.endswith(CODE_SUFFIXES)}
    return sorted(reads | {"+" + f for f in trace["listed"]} | set(EXTRA_INPUTS.get(name, [])) | ({script} if script else set()))


def verify_inputs(inputs, traces, ran):
    """Failing lines: a check that read a file its entry does not list, or wrote to the repository."""
    bad = []
    for name in ran:
        trace, entry = traces.get(name), inputs.get(name)
        if entry is None:
            bad.append("inputs_map: %s has no entry in check_inputs.json" % name)
            continue
        if trace is None:
            continue
        for path in sorted(f for f in trace["read"] if f.endswith(CODE_SUFFIXES)):
            if not covered(path, entry):
                bad.append("inputs_map: %s read %s, which its entry in check_inputs.json does not list" % (name, path))
        for path in sorted(trace["written"]):
            bad.append("inputs_map: %s wrote %s inside the repository" % (name, path))
    return bad


def changed_files(base):
    """{path: A, D or M} for the files changed since base: committed, uncommitted and new; last_full_run.md and the outputs folder aside."""
    out = {l.split("\t")[-1]: l[0] for l in git("diff", "--name-status", "--no-renames", base).splitlines() if "\t" in l}
    out.update({p: "A" for p in git("ls-files", "-o", "--exclude-standard").splitlines()})
    return {p: s for p, s in sorted(out.items()) if p and not p.startswith("Claude outputs/") and p != "tools/verify/last_full_run.md"}


def last_good(path):
    """The nearest commit at or behind HEAD that a push run of Checks succeeded for, from the file holding GitHub's list of runs; None
    when the file cannot be read or names no such commit."""
    try:
        runs = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))["workflow_runs"]
        passed = {r["head_sha"] for r in runs if r["event"] == "push" and r["conclusion"] == "success"}
        behind = [(int(git("rev-list", "--count", sha + "..HEAD")), sha) for sha in passed
                  if subprocess.run(["git", "merge-base", "--is-ancestor", sha, "HEAD"], cwd=REPO, capture_output=True).returncode == 0]
    except Exception:
        return None
    return min(behind)[1] if behind else None


def inputs_at(base):
    """The entries of check_inputs.json at the commit base, or None when they cannot be read."""
    try:
        return json.loads(git("show", base + ":" + INPUTS_PATH))["checks"]
    except Exception:
        return None


def select(names, changed, inputs, before=None):
    """(checks to run, {check: first changed file that selects it}, changed files no check reads). changed is {path: A, D or M}; before
    holds check_inputs.json's entries at the commit the changes are counted from, and without it a change to that file picks every check."""
    runner = next((f for f in changed if f in RUNNER_FILES), None)
    own = {n for n in names if before is None or before.get(n) != inputs.get(n)} if INPUTS_PATH in changed else set()
    why = {}
    for n in names:
        found = next((f for f, st in changed.items() if covered(f, SUBJECTS.get(n, inputs.get(n, ["**"])), st)), None)
        if not found and n in own:
            found = INPUTS_PATH
        if not found and n not in SUBJECTS:
            found = runner
        if found:
            why[n] = found
    unread = [f for f, st in changed.items() if not any(inputs.get(n) != ["**"] and covered(f, inputs.get(n, []), st) for n in names)]
    return [n for n in names if n in why], why, unread


# ---- running ---------------------------------------------------------------------------------------------------------------

def run_check(name, command, folder, extra, trace_dir):
    """(row, output, debris) for one check."""
    start = time.time()
    env = common.child_env(PYTHONIOENCODING="utf-8", CHEMCALC_TRACE_NAME=name, CHEMCALC_TRACE_DIR=str(trace_dir), **extra)
    env["PYTHONPATH"] = os.pathsep.join(p for p in (str(VERIFY / "trace"), env.get("PYTHONPATH", "")) if p)
    env["NODE_OPTIONS"] = ("%s --import=%s" % (env.get("NODE_OPTIONS", ""), (VERIFY / "read_trace.mjs").as_uri())).strip()
    process = subprocess.Popen(command, cwd=folder, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace")
    common._kill_on_close(process)
    output = process.communicate()[0]
    temp = pathlib.Path(env["TEMP"])
    debris = (name, common.size_of(temp)) if any(temp.iterdir()) else None
    common.remove(temp)
    return (name, result_of(name, output), process.returncode, round(time.time() - start)), output, debris


def write_summary(rows, failures):
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    lines = ["| Check | Result | Exit | Seconds |", "| --- | --- | --- | --- |"]
    lines += ["| %s | %s | %d | %d |" % (n, r.replace("|", "\\|"), c, s) for n, r, c, s in rows]
    for name, bad in failures:
        lines += ["", "**%s**" % name, "", "```", *bad, "```"]
    with open(path, "a", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    args = sys.argv[1:]
    logs = None
    if "--logs" in args:
        i = args.index("--logs")
        logs = pathlib.Path(args[i + 1]); del args[i:i + 2]
        logs.mkdir(parents=True, exist_ok=True)
    jobs = 1
    if "--jobs" in args:
        i = args.index("--jobs")
        jobs = int(args[i + 1]); del args[i:i + 2]
    runs_file = None
    if "--runs" in args:
        i = args.index("--runs")
        runs_file = args[i + 1]; del args[i:i + 2]
    write_map = "--write-map" in args
    if write_map:
        args.remove("--write-map")
    every = commands()
    if args[:1] == ["--list"]:
        print("\n".join(n for n, *_ in every))
        return
    if args[:1] == ["--matrix"]:
        base = last_good(runs_file) if runs_file else (args[1] if len(args) > 1 else None)
        inputs = load_inputs()
        picked = None
        if base and inputs is not None and git("rev-parse", "--verify", "-q", base + "^{commit}"):
            changed = changed_files(base)
            picked, why, unread = select([n for n, *_ in every], changed, inputs, inputs_at(base))
            print("changed since %s: %d file(s); %d checks picked; not read by any check: %s" % (base, len(changed), len(picked), ", ".join(unread) or "none"), file=sys.stderr)
            for n in picked:
                print("  %s  (%s)" % (n, why[n]), file=sys.stderr)
        else:
            print("no commit to count changes from: every check", file=sys.stderr)
        print("matrix=" + json.dumps(matrix(picked)))
        print("run=" + ("false" if picked == [] else "true"))
        return
    only = args[1:] if args[:1] == ["--only"] else None
    if only is not None:
        unknown = [n for n in only if n not in {c[0] for c in every}]
        if unknown:
            sys.exit("full_run.py --only: no check is named %s. Names are separated by spaces; --list prints them. Nothing was run." % ", ".join(unknown))
        if not only:
            sys.exit("full_run.py --only: there is no check to run. Give one or more names; --list prints them.")
    inputs = load_inputs()
    if args[:1] == ["--changed"]:
        if inputs is None:
            sys.exit("tools/verify/check_inputs.json is missing; run full_run.py --write-map first")
        base = args[1] if len(args) > 1 else ("origin/clear-testing" if git("rev-parse", "--verify", "-q", "origin/clear-testing") else "HEAD")
        changed = changed_files(base)
        only, why, unread = select([n for n, *_ in every], changed, inputs, inputs_at(base))
        print("changed since %s: %d file(s); %d of %d checks picked" % (base, len(changed), len(only), len(every)), flush=True)
        for n in only:
            print("  %s  (%s)" % (n, why[n]), flush=True)
        if unread:
            print("  not read by any check: " + ", ".join(unread), flush=True)
    commit = git("rev-parse", "HEAD")
    changed_now = [l for l in git("status", "--porcelain").splitlines() if "Claude outputs/" not in l and "last_full_run.md" not in l]
    todo = [c for c in every if only is None or c[0] in only]
    order = {c[0]: i for i, c in enumerate(every)}
    seconds = last_seconds()
    queue = sorted(todo, key=lambda c: -seconds.get(c[0], 0)) if jobs > 1 else todo
    rows, failures, debris, began = [], [], [], time.time()
    free_before = shutil.disk_usage(common.CHECKS).free
    trace_dir = common.make_dir("work", "trace-")
    lock = threading.Lock()

    def one(command):
        name, cmd, folder, extra = command
        try:
            row, output, left = run_check(name, cmd, folder, extra, trace_dir)
        except Exception as e:      # a check that could not be started is a failing check, and the others go on
            row, output, left = (name, "", 1, 0), "FAIL  %s could not be run: %r" % (name, e), None
        if logs:
            (logs / (name + ".log")).write_text(output, encoding="utf-8")
        bad = failing(output, row[2])
        with lock:
            rows.append(row)
            if left:
                debris.append(left)
            print("%s | exit %d | %s | %d s" % (name, row[2], row[1], row[3]), flush=True)
            if bad:
                failures.append((name, bad))
                print("\n".join("    " + l for l in bad), flush=True)

    if jobs > 1:
        with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
            list(pool.map(one, queue))
    else:
        for command in queue:
            one(command)
    rows.sort(key=lambda r: order[r[0]])
    traces = read_traces(trace_dir)
    empty = {"read": set(), "listed": set(), "written": set()}
    if write_map and (args[:1] == [] or only is not None):
        inputs = dict(inputs or {})
        inputs.update({name: entries_from(traces.get(name, empty), name, script_of(command, folder)) for name, command, folder, _ in every if only is None or name in only})
        INPUTS.write_text("{\"checks\": {\n" + ",\n".join(" %s: %s" % (json.dumps(n), json.dumps(v)) for n, v in sorted(inputs.items())) + "\n}}\n", encoding="utf-8")
        print("wrote %s: %d checks" % (INPUTS.name, len(inputs)), flush=True)
    mapped = verify_inputs(inputs, traces, [r[0] for r in rows]) if inputs is not None else []
    for line in mapped:
        print("FAIL  " + line, flush=True)
    if mapped:
        failures.append(("inputs_map", mapped))
    state = checks_state()
    left_over = guard(state, debris)
    if left_over:
        failures.append(("checks_folder", left_over))
    if os.environ.get("GITHUB_ACTIONS"):
        for annotation in github_annotations(failures):
            print(annotation, flush=True)
    write_summary(rows, failures)
    if only is not None:
        sys.exit(1 if any(r[2] for r in rows) or left_over or mapped else 0)
    skipped = ["estimate_pdf_corpus_check.mjs: local only, run by hand with ESTIMATE_PDF_CORPUS set to a folder of real request bodies, which is not in the repository"]
    text = ["# Last full check run", "",
            "- Commit: `%s`%s" % (commit, " with %d uncommitted change(s)" % len(changed_now) if changed_now else ""),
            "- Date: %s" % datetime.date.today().isoformat(),
            "- Environment: %s; headless browser %s; Python %s; Node %s" % (platform.platform(), browser_version(), platform.python_version(),
                                                                       subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip()),
            "- Supabase: browser checks use a fake client or a faked `fetch`; nothing is sent to the project",
            "- Network: on (pages load their libraries from the outside code hosts)",
            "- Duration: %d minutes, %d check(s) at a time" % (round((time.time() - began) / 60), jobs),
            "- Checks folder: `%s`; free space %.2f GB before, %.2f GB after" % (common.CHECKS, free_before / 1e9, state[0] / 1e9),
            "- Left behind: %d folder(s), %.1f MB; the folder holds %.1f MB besides %.1f MB of kept snapshots and frozen trees; check browsers running at the end: %d"
            % (len(state[1]), sum(n for _, n in state[1]) / 1e6, state[2] / 1e6, state[3] / 1e6, len(state[4])), "",
            "## Results", "", "| Check | Result | Exit | Seconds |", "| --- | --- | --- | --- |"]
    text += ["| %s | %s | %d | %d |" % (n, r.replace("|", "\\|"), c, s) for n, r, c, s in rows]
    text += ["", "## Failing lines", ""]
    text += [part for name, lines in failures for part in ("### " + name, "", "```", *lines, "```", "")] or ["None.", ""]
    text += ["## Not run", ""] + (["- " + s for s in skipped] or ["None."])
    text += ["", "The other files in tools/verify are shared modules, fakes, servers and tools that compare two captures; they check nothing on their own.",
             "", "## Known failures", "", known_failures(), ""]
    RECORD.write_bytes("\n".join(text).encode("utf-8"))
    print("DONE: %d checks, %d with a non-zero exit, record written to %s" % (len(rows), sum(1 for r in rows if r[2]), RECORD.name))
    sys.exit(1 if left_over or mapped else 0)


if __name__ == "__main__":
    main()
