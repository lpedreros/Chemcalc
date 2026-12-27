"""Checks which checks a push runs on GitHub, without GitHub. full_run.py --matrix --runs is given a throwaway git repository, holding
a copy of check_inputs.json and commits that change files by name, and lists of earlier runs made up here; each case prints the checks
and jobs it picks. Also checks the rules of .github/workflows/checks.yml, the lists in the mutation scripts, and that full_run.py --only exits
with a message and runs nothing when a name is not a check or no name is given.

    python tools/verify/plan_decision_check.py

No browser and no network. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import contextlib, io, json, os, re, subprocess

import common
import full_run

results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:400],)))


folder = common.make_dir("work", "pd-")
repo = folder / "repo"
NAMES = [n for n, *_ in full_run.commands()]
INPUTS = full_run.load_inputs()
MAP = full_run.INPUTS_PATH
MUTATIONS = set(full_run.MUTATIONS)
SAVED, PDF, IMPORT, LOGO, SNAPSHOT = full_run.MUTATIONS

SCHEMA = "supabase/migrations/proposed/saved_clients/20261218000000_saved_clients_schema.sql"
IMPORT_SQL = "supabase/migrations/proposed/saved_clients/20261218000100_saved_clients_import.sql"
PDF_HANDLER, IMPORT_HANDLER = "supabase/functions/estimate-pdf/handler.ts", "supabase/functions/logo-import/handler.ts"
PAGE = "testing/about.html"
# The mutation suites each changed file picks: the code they break on purpose, their scripts and tests they rely on.
SUBJECT_CASES = {
    SCHEMA: {SAVED}, IMPORT_SQL: {SAVED}, "testing/clients.js": {SAVED}, "testing/materials_library.js": {SAVED},
    "testing/estimate.js": {SAVED, LOGO}, "testing/trello.js": {LOGO, SNAPSHOT}, "testing/auth.js": {LOGO},
    PDF_HANDLER: {PDF, LOGO}, IMPORT_HANDLER: {IMPORT},
    **{"tools/verify/%s.mjs" % suite: {suite} for suite in full_run.MUTATIONS},
    "tools/verify/saved_clients_check.py": {SAVED}, "tools/verify/estimate_snapshot_browser_check.py": {LOGO, SNAPSHOT},
    "tools/verify/estimate_pdf_handler.test.mjs": {PDF}, "tools/verify/logo_import_address.test.mjs": {IMPORT},
    "tools/verify/estimate_logo_client.test.mjs": {LOGO},
}
SHARED_PAGE_FILES = ("testing/global-account-modal.js", "testing/style.css")
DOCS = "tools/verify/README.md"
FILES = sorted({MAP, PAGE, DOCS, *SUBJECT_CASES, *SHARED_PAGE_FILES, *full_run.RUNNER_FILES})

(folder / "gitconfig").write_bytes(b"")
# The throwaway repository takes nothing from the git settings of this computer.
GIT_ENV = dict(os.environ, GIT_CONFIG_GLOBAL=str(folder / "gitconfig"), GIT_CONFIG_NOSYSTEM="1",
               GIT_AUTHOR_NAME="check", GIT_AUTHOR_EMAIL="check@example.test", GIT_COMMITTER_NAME="check", GIT_COMMITTER_EMAIL="check@example.test")


def git(*args):
    return subprocess.run(["git", *args], cwd=repo, env=GIT_ENV, capture_output=True, text=True, check=True).stdout.strip()


def put(path, text):
    (repo / path).parent.mkdir(parents=True, exist_ok=True)
    (repo / path).write_text(text, encoding="utf-8")


def committed():
    git("add", "-A")
    git("commit", "-q", "-m", "change")
    return git("rev-parse", "HEAD")


def start():
    repo.mkdir()
    git("init", "-q")
    for path in FILES:
        put(path, (common.REPO / path).read_text(encoding="utf-8") if path == MAP or path.endswith("_mutation.mjs") else "first\n")
    return committed()


base = start()


def back():
    git("checkout", "-q", "--force", "--detach", base)


def commit(*paths):
    for path in paths:
        put(path, (repo / path).read_text(encoding="utf-8") + "changed\n")
    return committed()


def commit_entry(name):
    """A commit that changes one check's entry in check_inputs.json."""
    data = json.loads((repo / MAP).read_text(encoding="utf-8"))
    data["checks"][name] = data["checks"][name] + ["testing/robots.txt"]
    put(MAP, json.dumps(data))
    return committed()


def runs(*entries):
    """GitHub's list of runs, from (commit, conclusion) or (commit, conclusion, event)."""
    return json.dumps({"workflow_runs": [{"head_sha": e[0], "conclusion": e[1], "event": e[2] if len(e) > 2 else "push"} for e in entries]})


def plan(*args):
    """What `full_run.py --matrix ...` prints for the throwaway repository: (the checks that run, {job: its checks})."""
    out, said = io.TextIOWrapper(io.BytesIO(), encoding="utf-8"), io.StringIO()
    real = full_run.REPO, full_run.INPUTS, sys.argv
    full_run.REPO, full_run.INPUTS, sys.argv = repo, repo / MAP, ["full_run.py", "--matrix", *args]
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(said):
            full_run.main()
    finally:
        full_run.REPO, full_run.INPUTS, sys.argv = real
    out.flush()
    lines = dict(line.split("=", 1) for line in out.buffer.getvalue().decode("utf-8").splitlines())
    if lines["run"] != "true":
        return set(), {}
    jobs = {job["name"]: job["checks"].split() for job in json.loads(lines["matrix"])["include"]}
    return {n for checks in jobs.values() for n in checks}, jobs


def push(listing):
    """The plan for the commit at HEAD, given the list of runs; None stands for a list that was never written."""
    path = folder / "good_runs.json"
    path.unlink(missing_ok=True)
    if listing is not None:
        path.write_text(listing, encoding="utf-8")
    return plan("--runs", str(path))


def show(label, picked, jobs):
    named = "every check but the mutation suites" if picked == set(NAMES) - MUTATIONS else "every check" if picked == set(NAMES) else " ".join(sorted(picked)) or "none"
    print("case | %s | %d checks: %s | %d jobs: %s" % (label, len(picked), named, len(jobs), " ".join(jobs) or "none"))


def readers(*paths):
    """The checks, mutation suites aside, whose entry names one of the files."""
    return {n for n in NAMES if n not in MUTATIONS and any(full_run.covered(p, INPUTS[n]) for p in paths)}


def fit(jobs):
    """Every job holds at least one check, and only checks GITHUB_JOBS puts in it."""
    return all(checks and all((n.startswith("node_") if job == "node" else n in full_run.GITHUB_JOBS[job]) for n in checks) for job, checks in jobs.items())


# ---- one push after a good one -------------------------------------------------------------------------------------------
back(); commit(PAGE)
picked, jobs = push(runs((base, "success")))
show("one site page changed (%s)" % PAGE, picked, jobs)
check("one site page changed: the checks that read it and no others, no mutation suite, each in its own job",
      picked == readers(PAGE) and {"upgrade_check", "sync_library", "comment_rule_check"} <= picked and "snapshot_flow" not in picked and fit(jobs), sorted(picked))

# ---- two pushes ----------------------------------------------------------------------------------------------------------
both = readers(IMPORT_HANDLER, PAGE) | {IMPORT}
for label, ending in (("was cancelled", "cancelled"), ("failed", "failure"), ("has no run", None)):
    back(); first = commit(IMPORT_HANDLER); commit(PAGE)
    picked, jobs = push(runs(*([(first, ending)] if ending else []), (base, "success")))
    show("two pushes, the first %s (%s, then %s)" % (label, IMPORT_HANDLER, PAGE), picked, jobs)
    check("two pushes, the first %s: the second runs what both changed" % label, picked == both and {"node_logo_import_handler", IMPORT} <= picked and fit(jobs), sorted(picked))
back(); first = commit(IMPORT_HANDLER); commit(PAGE)
picked, jobs = push(runs((first, "success"), (base, "success")))
show("two pushes, the first succeeded", picked, jobs)
check("two pushes, the first succeeded: the second runs only what it changed itself", picked == readers(PAGE) and IMPORT not in picked, sorted(picked))

# ---- a docs file, one entry, a runner file -------------------------------------------------------------------------------
back(); commit(DOCS)
picked, jobs = push(runs((base, "success")))
show("only a docs file changed (%s)" % DOCS, picked, jobs)
check("only a docs file changed: nothing runs", picked == set() and jobs == {}, sorted(picked))

for name in ("s1_text_check", IMPORT):
    back(); commit_entry(name)
    picked, jobs = push(runs((base, "success")))
    show("one entry changed in check_inputs.json (%s)" % name, picked, jobs)
    check("one entry changed in check_inputs.json (%s): that check, and plan_decision_check, which reads the file" % name,
          picked == {name, "plan_decision_check"} and fit(jobs), sorted(picked))

for path in full_run.RUNNER_FILES:
    back(); commit(path)
    picked, jobs = push(runs((base, "success")))
    show("a runner file changed (%s)" % path, picked, jobs)
    check("a runner file changed (%s): every check but the mutation suites, and no job of theirs" % path,
          picked == set(NAMES) - MUTATIONS and not any(job.startswith("mutation-") for job in jobs) and fit(jobs), sorted(set(NAMES) - MUTATIONS - picked))
back(); commit("tools/verify/common.py", "testing/trello.js")
picked, jobs = push(runs((base, "success")))
show("a runner file and testing/trello.js changed", picked, jobs)
check("a runner file and testing/trello.js: every check but the mutation suites, and the two that break trello.js", picked == (set(NAMES) - MUTATIONS) | {LOGO, SNAPSHOT}, sorted(picked & MUTATIONS))

# ---- the mutation suites -------------------------------------------------------------------------------------------------
for path, suites in SUBJECT_CASES.items():
    back(); commit(path)
    picked, jobs = push(runs((base, "success")))
    print("case | %s changed | mutation suites: %s | %d other checks" % (path, " ".join(sorted(picked & MUTATIONS)) or "none", len(picked - MUTATIONS)))
    check("%s changed: of the mutation suites, exactly %s" % (path, " and ".join(sorted(suites))), picked & MUTATIONS == suites and fit(jobs), sorted(picked & MUTATIONS))

for path in SHARED_PAGE_FILES:
    back(); commit(path)
    picked, jobs = push(runs((base, "success")))
    show("a shared page file changed (%s)" % path, picked, jobs)
    check("a shared page file changed (%s): the checks that read it, and no mutation suite" % path, picked == readers(path) and picked and fit(jobs), sorted(picked))

# ---- no good run ---------------------------------------------------------------------------------------------------------
back(); commit(PAGE)
for label, listing in (("an empty list", runs()), ("only cancelled and failed runs", runs((base, "cancelled"), (base, "failure"))),
                       ("only a commit that is not in the history", runs(("0" * 40, "success"))), ("only a run that was not a push", runs((base, "success", "schedule"))),
                       ("an error message in place of the list", "gh: HTTP 403: Resource not accessible by integration"), ("an empty file", ""), ("no file", None)):
    picked, jobs = push(listing)
    show("no good run found: %s" % label, picked, jobs)
    check("no good run found (%s): every check, mutation suites included" % label, picked == set(NAMES) and fit(jobs), sorted(set(NAMES) - picked))
picked, jobs = plan()
show("a full run (--matrix alone)", picked, jobs)
check("a full run: every check in every job", picked == set(NAMES) and jobs == full_run.github_jobs(), sorted(set(NAMES) - picked))

# ---- the lists in the mutation scripts -----------------------------------------------------------------------------------
listed = {name: full_run.subjects(name) for name in full_run.MUTATIONS}
check("every mutation script names the files that pick it", all(len(v) > 1 for v in listed.values()), listed)
check("a mutation script without a list is picked by every change", full_run.subjects("no_such_mutation") == ["**"], full_run.subjects("no_such_mutation"))
gone = sorted({p for paths in listed.values() for p in paths if not ((common.REPO / p[:-3]).is_dir() if p.endswith("/**") else (common.REPO / p).is_file())})
check("every file and folder a mutation script names exists", not gone, gone)

# ---- --only --------------------------------------------------------------------------------------------------------------
for label, args, said in (("a name it does not know", ["nosuchcheck"], "no check is named nosuchcheck"),
                          ("a known name and an unknown one", ["sync_library", "nosuchcheck"], "no check is named nosuchcheck"),
                          ("two names joined by a comma", ["sync_library,help_parity"], "no check is named sync_library,help_parity"),
                          ("no name at all", [], "there is no check to run")):
    run = subprocess.run([sys.executable, str(common.REPO / "tools" / "verify" / "full_run.py"), "--only", *args], cwd=common.REPO, capture_output=True, text=True, timeout=300)
    check("full_run.py --only with %s: a non-zero exit, a message that says why, and no check run" % label,
          run.returncode != 0 and said in run.stderr and "| exit" not in run.stdout, (run.returncode, run.stdout[-200:], run.stderr[-200:]))

# ---- the workflow --------------------------------------------------------------------------------------------------------
workflow = (common.REPO / ".github" / "workflows" / "checks.yml").read_text(encoding="utf-8")
head = workflow[:workflow.index("jobs:")]
planning = workflow[workflow.index("  plan:"):workflow.index("  checks:")]
running = workflow[workflow.index("  checks:"):workflow.index("  result:")]
check("the workflow runs on pushes to clear-testing, once a week, and from the Run workflow button",
      "branches: [clear-testing, 'ci-try/**']" in head and re.search(r"schedule:\s*\n\s+- cron: '\d+ \d+ \* \* \d'", head) and "workflow_dispatch:" in head, head)
check("a full run has a concurrency group of its own, and only a push cancels a run",
      "group: checks-${{ github.event_name == 'push' && github.ref || 'full' }}" in head and "cancel-in-progress: ${{ github.event_name == 'push' }}" in head, head)
check("a push asks for the successful push runs of clear-testing and passes them to the plan",
      "workflows/checks.yml/runs?branch=clear-testing&event=push&status=success" in planning and '--matrix --runs "$RUNNER_TEMP/good_runs.json"' in planning
      and '|| rm -f "$RUNNER_TEMP/good_runs.json"' in planning, planning)
check("the run list is written outside the repository, so it is never counted as a changed file", "good_runs.json" not in workflow.replace("$RUNNER_TEMP/good_runs.json", ""))
check("a full run checks out clear-testing, and the checks jobs check out the commit the plan read",
      "ref: ${{ github.event_name == 'push' && github.sha || 'clear-testing' }}" in planning and "ref: ${{ needs.plan.outputs.sha }}" in running
      and 'echo "sha=$(git rev-parse HEAD)" >> "$GITHUB_OUTPUT"' in planning)
check("actions: read is on the plan job only, next to contents: read", workflow.count("actions: read") == 1 and re.search(r"permissions:\s*\n\s+contents: read\s*\n\s+actions: read", planning), workflow.count("actions: read"))
check("the checks job runs only when the plan says so, and All checks passes on a skip only when the plan itself succeeded", "if: needs.plan.outputs.run == 'true'" in workflow and 'test "${{ needs.plan.result }}" = "success"' in workflow)

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
