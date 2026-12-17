"""Checks which failed runs retry_once repeats.

    python tools/verify/retry_once_check.py

Runs small stand-in checks through retry_once.guard; no browser. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import pathlib, subprocess, sys

import common
import retry_once

HERE = pathlib.Path(__file__).resolve().parent
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:600],)))


# a stand-in check: run number n prints lines[n] (the last entry repeats) and fails if a line starts with FAIL
STAND_IN = """import pathlib, sys
sys.dont_write_bytecode = True
sys.path.insert(0, %r)
import retry_once
retry_once.guard(__file__)
runs = pathlib.Path(__file__ + ".runs")
n = int(runs.read_text()) if runs.exists() else 0
runs.write_text(str(n + 1))
lines = %r
line = lines[min(n, len(lines) - 1)]
print(line)
sys.exit(1 if line.startswith("FAIL") else 0)
"""


def stand_in(folder, name, lines):
    path = pathlib.Path(folder) / (name + ".py")
    path.write_text(STAND_IN % (str(HERE), lines), encoding="utf-8")
    run = subprocess.run([sys.executable, str(path)], capture_output=True, text=True, encoding="utf-8", env=common.child_env())
    return run.returncode, run.stdout, int(pathlib.Path(str(path) + ".runs").read_text())


BARE = "FAIL  no page errors -- ['error: Script error.']"
PASSED = "PASS  no page errors"
OWN = "FAIL  no page errors -- ['error: Uncaught Error: thrown by a script of the site']"

folder = common.make_dir("work", "retry-")
code, out, runs = stand_in(folder, "once", [BARE, PASSED])
check("a bare Script error. is run once more, and a pass then passes",
      code == 0 and runs == 2 and "retried once: " in out and not [x for x in out.splitlines() if x.startswith("FAIL")], (code, runs, out))
code, out, runs = stand_in(folder, "twice", [BARE])
check("a second failure fails, with no third run", code == 1 and runs == 2, (code, runs, out))
code, out, runs = stand_in(folder, "own", [OWN, PASSED])
check("an error from a script of the site is never run again", code == 1 and runs == 1 and "retried" not in out, (code, runs, out))
common.remove(folder)

check("a failed load from an outside code host is run again",
      retry_once.reason("FAIL  x -- ['Failed to load resource: net::ERR_FAILED https://code.jquery.com/jquery.js']"))
check("a failed load from an outside code host with a port and a query is run again",
      retry_once.reason("FAIL  x -- ['Failed to load resource: net::ERR_FAILED https://CDN.JSDELIVR.NET:443/a.js?x=1']"))
for name, output in (
        ("a failed load from the site itself", "FAIL  x -- ['Failed to load resource: net::ERR_FAILED http://127.0.0.1/main.js']"),
        ("one outside error beside one of the site's", "FAIL  x -- ['error: Script error.', 'error: Uncaught TypeError: a is null']"),
        ("an outside error beside another failing line", BARE + "\nFAIL  the total is right -- 3"),
        ("a failing line with no evidence", "FAIL  the total is right"),
        ("a failing line whose evidence is state", "FAIL  signed out -- {'token still stored': True, 'errors': []}"),
        ("an outside host named only in the query of another address", "FAIL  x -- ['Failed to load resource: net::ERR_FAILED https://evil.example/?x=//cdn.jsdelivr.net']"),
        ("an outside host named only in the path of another address", "FAIL  x -- ['Failed to load resource: net::ERR_FAILED https://evil.example/cdn.jsdelivr.net/a.js']"),
        ("a host that only begins with an outside host", "FAIL  x -- ['Failed to load resource: net::ERR_FAILED https://cdn.jsdelivr.net.evil.example/a.js']"),
        ("an outside host in the user name of another address", "FAIL  x -- ['Failed to load resource: net::ERR_FAILED https://cdn.jsdelivr.net@evil.example/a.js']"),
        ("a load that names an outside host beside the site", "FAIL  x -- ['Failed to load resource: net::ERR_FAILED https://cdn.jsdelivr.net/a.js http://127.0.0.1/main.js']")):
    check("not run again: %s" % name, retry_once.reason(output) is None, retry_once.reason(output))

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
