"""Runs a browser check a second time when only an outside script made it fail.

A check calls guard(__file__) before main(), and then runs as a child process. If it fails and the only evidence on every
FAIL line is a bare "Script error." (no file or line, which a browser gives for a script from another host) or a failed
load from an outside code host, "retried once: <reason>" is printed and the whole check runs once more, with the first
run's lines indented above it. The second run decides the result. An error with a message of its own, as the site's
scripts give, is never retried.
"""
import sys
sys.dont_write_bytecode = True
import ast, os, re, subprocess, sys
import urllib.parse

import common

HOSTS = ("cdn.jsdelivr.net", "code.jquery.com", "stackpath.bootstrapcdn.com", "cdnjs.cloudflare.com")
BARE = re.compile(r"(error: |console\.error: |Uncaught )?Script error\.?")
LOAD = re.compile(r"failed to load|net::ERR_", re.I)
URL = re.compile(r"https?://[^\s'\"<>)\]]+", re.I)


def outside(entry):
    """True if one recorded error can only have come from outside the site."""
    if BARE.fullmatch(entry.strip()):
        return True
    hosts = [(urllib.parse.urlsplit(url).hostname or "").lower() for url in URL.findall(entry)]
    return bool(LOAD.search(entry)) and bool(hosts) and all(host in HOSTS for host in hosts)


def reason(output):
    """Why a failed run is to be repeated, or None."""
    failed = [line for line in output.splitlines() if line.startswith("FAIL")]
    seen = []
    for line in failed:
        _, separator, detail = line.partition(" -- ")
        try:
            entries = ast.literal_eval(detail)
        except (ValueError, SyntaxError):
            entries = detail
        entries = [entries] if isinstance(entries, str) else entries
        if not (separator and isinstance(entries, list) and entries and all(isinstance(e, str) and outside(e) for e in entries)):
            return None
        seen += entries
    return "%d failing line(s) with only outside script errors, first: %s" % (len(failed), seen[0][:120]) if seen else None


def guard(script):
    script = os.path.abspath(script)
    if os.environ.get("CHEMCALC_ATTEMPT") == script:
        return
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    def attempt():
        return subprocess.run([sys.executable, script] + sys.argv[1:], env=common.child_env(CHEMCALC_ATTEMPT=script, PYTHONIOENCODING="utf-8"),
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace")

    run = attempt()
    why = reason(run.stdout) if run.returncode else None
    if why:
        sys.stdout.write("".join("  first run: %s\n" % line for line in run.stdout.splitlines()))
        print("retried once: " + why)
        sys.stdout.flush()
        run = attempt()
    sys.stdout.write(run.stdout)
    sys.exit(run.returncode)
