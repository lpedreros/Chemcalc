"""Checks the decision that lets the GitHub suite skip: it skips only when no changed file is read by a check AND the Checks run for the
previous head finished with success. Gives that decision every state of the previous run (success, success that was itself a skip,
cancelled, failure, still running, queued, no run found, and a lookup that failed in three ways) and the two kinds of change, and checks
that the workflow asks for the run list, outside the repository, with the one extra permission on the plan job only. Also checks that
full_run.py --only exits with a message and runs nothing when a name is not a check or no name is given.

    python tools/verify/plan_decision_check.py

No browser and no network. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import json, re, subprocess

import common
import full_run

results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:400],)))


folder = common.make_dir("work", "pd-")


def runs_file(name, text):
    path = folder / name
    path.write_text(text, encoding="utf-8")
    return str(path)


def listing(*runs):
    return json.dumps({"total_count": len(runs), "workflow_runs": [dict({"created_at": "2026-12-20T0%d:00:00Z" % i}, **r) for i, r in enumerate(runs)]})


done = {"status": "completed"}
STATES = [
    ("success", listing(dict(done, conclusion="success")), True),
    ("success that was itself a skip", listing(dict(done, conclusion="success", display_title="Checks skipped: no file a check reads changed")), True),
    ("an old failure, then a newer success", listing(dict(done, conclusion="failure"), dict(done, conclusion="success")), True),
    ("cancelled", listing(dict(done, conclusion="cancelled")), False),
    ("failure", listing(dict(done, conclusion="failure")), False),
    ("an old success, then a newer failure", listing(dict(done, conclusion="success"), dict(done, conclusion="failure")), False),
    ("still running", listing({"status": "in_progress", "conclusion": None}), False),
    ("queued", listing({"status": "queued", "conclusion": None}), False),
    ("no run found", json.dumps({"total_count": 0, "workflow_runs": []}), False),
    ("a lookup that returned an error message", "gh: HTTP 403: Resource not accessible by integration", False),
    ("a lookup that returned an empty file", "", False),
    ("a lookup that returned no run list", json.dumps({"message": "Not Found"}), False),
]
names = [n for n, *_ in full_run.commands()]
inputs = full_run.load_inputs()
unread = {"about.html": "M", "tools/verify/last_full_run.md": "M"}
read = {"testing/style.css": "M"}
unread_selected = full_run.select(names, unread, inputs)[0]
read_selected = full_run.select(names, read, inputs)[0]
check("a change to a root copy and a record is read by no check, and a change to testing/style.css is read by some", not unread_selected and read_selected, [unread_selected, read_selected[:3]])

for i, (label, text, passed) in enumerate(STATES):
    path = runs_file("state%d.json" % i, text)
    got = full_run.previous_run_passed(path)
    check("previous run '%s': counted as %s" % (label, "success" if passed else "not success"), got is passed, got)
    check("...with only unread files changed the suite %s" % ("skips" if passed else "runs"), full_run.run_needed(unread_selected, got) is (not passed), got)
    check("...with a file a check reads changed the suite runs", full_run.run_needed(read_selected, got) is True)
check("a lookup that wrote no file at all counts as not success, so the suite runs", full_run.previous_run_passed(str(folder / "absent.json")) is False and full_run.run_needed(unread_selected, False) is True)

for label, args, said in (("a name it does not know", ["nosuchcheck"], "no check is named nosuchcheck"),
                          ("a known name and an unknown one", ["sync_library", "nosuchcheck"], "no check is named nosuchcheck"),
                          ("two names joined by a comma", ["sync_library,help_parity"], "no check is named sync_library,help_parity"),
                          ("no name at all", [], "there is no check to run")):
    run = subprocess.run([sys.executable, str(common.REPO / "tools" / "verify" / "full_run.py"), "--only", *args], cwd=common.REPO, capture_output=True, text=True, timeout=300)
    check("full_run.py --only with %s: a non-zero exit, a message that says why, and no check run" % label,
          run.returncode != 0 and said in run.stderr and "| exit" not in run.stdout, (run.returncode, run.stdout[-200:], run.stderr[-200:]))

workflow = (common.REPO / ".github" / "workflows" / "checks.yml").read_text(encoding="utf-8")
plan = workflow[workflow.index("  plan:"):workflow.index("  checks:")]
check("the workflow asks for the run list of the previous head and passes it to the plan", "workflows/checks.yml/runs?head_sha=${BEFORE}" in plan and '--previous-runs "$RUNNER_TEMP/previous_runs.json"' in plan and '|| rm -f "$RUNNER_TEMP/previous_runs.json"' in plan)
check("the run list is written outside the repository, so it is never counted as a changed file", "previous_runs.json" not in workflow.replace("$RUNNER_TEMP/previous_runs.json", ""))
check("the one new permission, actions: read, is on the plan job only, next to contents: read", workflow.count("actions: read") == 1 and "actions: read" in plan and re.search(r"permissions:\s*\n\s+contents: read\s*\n\s+actions: read", plan), workflow.count("actions: read"))
check("the checks job runs only when the plan says so, and All checks passes on a skip only when the plan itself succeeded", "if: needs.plan.outputs.run == 'true'" in workflow and 'test "${{ needs.plan.result }}" = "success"' in workflow)

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
