"""Checks the annotations the Checks workflow writes to the public run page for failing checks: every failing line is an error
annotation up to GitHub's limit for one step, a longer list is cut with one line that counts the rest, special characters are
escaped, nothing is written when no check failed, and a line is passed on exactly as the check printed it.

    python tools/verify/annotations_check.py

No browser and no network. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True

import full_run

results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:400],)))


def many(n, check_name="css_dead"):
    return [(check_name, ["FAIL  line %d" % i for i in range(n)])]


check("no failing check: no annotation", full_run.github_annotations([]) == [] and full_run.github_annotations([("a", [])]) == [])
one = full_run.github_annotations([("saved_clients_check", ["FAIL  a failing line -- detail"])])
check("one failing line: one error annotation titled with the check and carrying the line", one == ["::error title=saved_clients_check::FAIL  a failing line -- detail"], one)
check("the limit is the 10 error annotations GitHub shows for one step", full_run.GITHUB_ERROR_LIMIT == 10, full_run.GITHUB_ERROR_LIMIT)
ten = full_run.github_annotations(many(10))
check("exactly 10 failing lines: all 10 are shown and no count line is added", len(ten) == 10 and not any("more failing" in a for a in ten), ten)
twelve = full_run.github_annotations(many(12))
check("12 failing lines: the first 9 and one line counting the 3 not shown, 10 annotations in all", len(twelve) == 10 and twelve[:9] == ["::error title=css_dead::FAIL  line %d" % i for i in range(9)] and "3 more failing lines" in twelve[9], twelve)
several = full_run.github_annotations([("a", ["FAIL  one", "FAIL  two"]), ("b", ["FAIL  three"])])
check("lines from several checks come in order, each under its own check", several == ["::error title=a::FAIL  one", "::error title=a::FAIL  two", "::error title=b::FAIL  three"], several)
tricky = full_run.github_annotations([("x:y,z", ["FAIL  50% done\nnext, line: here\r"])])
check("percent signs, line breaks, colons and commas are escaped so the annotation stays one line", tricky == ["::error title=x%3Ay%2Cz::FAIL  50%25 done%0Anext, line: here"], tricky)
check("a line is passed on as printed: the text after '::error' is the line and nothing else", all(a.count("::") == 2 for a in several + twelve), several)
print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
