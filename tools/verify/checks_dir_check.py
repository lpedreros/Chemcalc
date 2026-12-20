"""Checks the folder every check writes to: where it is, that a run removes what it made however it ends, that the next run removes
what a stopped run left, that an unavailable folder stops a run before anything is written, and that no script writes anywhere else.

    python tools/verify/checks_dir_check.py

Runs small stand-in programs in a folder of its own under the checks folder, looking at DevTools ports 9412-9419 only (no check browser uses them), so it gives the same result while other checks run; no browser. CHECKS_SCAN_DIR points the scan of the
scripts at another copy of tools/verify. Exit code 0 only if every check passes.
"""
import sys
sys.dont_write_bytecode = True
import ast, http.server, os, re, subprocess, threading
from pathlib import Path

os.environ["CHEMCALC_DEVTOOLS_PORTS"] = "9412-9419"   # the stand-in programs below and this check look only at ports no other check uses

import common

HERE = Path(os.environ.get("CHECKS_SCAN_DIR", common.HERE))
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print("%s  %s%s" % ("PASS" if ok else "FAIL", name, "" if ok else " -- %s" % (str(detail)[:600],)))


root = common.make_dir("work", "cdc-") / "root"
root.mkdir()
env = dict(os.environ, **{common.CHECKS_ENV: str(root)})
PY = [sys.executable, "-c"]
LIB = "import sys; sys.dont_write_bytecode = True; sys.path.insert(0, %r); import common; " % str(common.HERE)
NODE_LIB = "import * as c from %r; " % (common.HERE / "checks_dir.mjs").as_uri()


def py(code, **extra):
    return subprocess.run(PY + [LIB + code], capture_output=True, text=True, encoding="utf-8", env=dict(env, **extra), timeout=120)


def node(code, **extra):
    return subprocess.run(["node", "--input-type=module", "-e", NODE_LIB + code], capture_output=True, text=True, encoding="utf-8",
                          env=dict(env, **extra), timeout=120)


def entries():
    return sorted(str(p.relative_to(root)) for kind in common.PER_RUN for p in (root / kind).glob("*")) if root.exists() else []


def missing_drive():
    return next(d + ":\\" for d in "QRSTUVWXY" if not os.path.exists(d + ":\\")) if os.name == "nt" else "/no_such_root/"


# ---- where the folders are
run = py("p = common.make_dir('profiles', 'edge-'); w = common.make_dir('work', 'x-'); print(p); print(w); print(common.CHECKS)")
lines = run.stdout.split()
check("a profile and a work folder are made under the checks folder", run.returncode == 0 and len(lines) == 3 and lines[0].startswith(str(root / "profiles"))
      and lines[1].startswith(str(root / "work")) and lines[2] == str(root), (run.returncode, run.stdout, run.stderr))
check("the folders a normal end made are gone", entries() == [], entries())

# ---- every way a run can end
for name, code in (("raises an error", "p = common.make_dir('work', 'x-'); raise RuntimeError('planted')"),
                   ("is stopped with Ctrl+C", "p = common.make_dir('work', 'x-'); raise KeyboardInterrupt"),
                   ("exits with a failure", "p = common.make_dir('work', 'x-'); sys.exit(3)")):
    run = py(code)
    check("a run that %s leaves nothing behind and still fails" % name, run.returncode != 0 and entries() == [], (run.returncode, entries(), run.stderr[-200:]))
run = node("const p = c.workDir('x-'); throw new Error('planted');")
check("a Node run that raises an error leaves nothing behind and still fails", run.returncode != 0 and entries() == [], (run.returncode, entries(), run.stderr[-200:]))
run = node("const p = c.workDir('x-'); process.exit(3);")
check("a Node run that exits with a failure leaves nothing behind", run.returncode == 3 and entries() == [], (run.returncode, entries()))
run = node("const p = c.workDir('x-'); console.log(p);")
check("a Node run that ends normally leaves nothing behind, and its folder was under the checks folder",
      run.returncode == 0 and run.stdout.strip().startswith(str(root / "work")) and entries() == [], (run.returncode, run.stdout, entries()))

# ---- a folder that cannot be removed fails the run and is named
if os.name == "nt":
    run = py("p = common.make_dir('work', 'held-'); held = open(p / 'held.txt', 'w'); held.write('x'); print(p)")
    check("a folder that cannot be removed is printed as a failing line and the run exits non-zero",
          run.returncode != 0 and re.search(r"^FAIL  left behind: .*held-\d+-[0-9a-f]{6}, \d+\.\d MB$", run.stdout, re.M), (run.returncode, run.stdout, run.stderr[-200:]))
    check("and the next run removes it", py("pass").returncode == 0 and entries() == [], entries())

# ---- what a stopped run left is removed by the next run, unless a check browser is up
dead = 2 ** 22 - 7
assert not common.alive(dead)
for kind in ("profiles", "work", "tmp"):
    (root / kind / ("old-%d-abcdef" % dead)).mkdir(parents=True)
    (root / kind / ("old-%d-abcdef" % dead) / "f.bin").write_bytes(b"x" * 1000)
(root / "work" / ("mine-%d-abcdef" % os.getpid())).mkdir()


class Stub(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"{}")

    def log_message(self, *a):
        pass


port = next((p for p in reversed(common.DEVTOOLS_PORTS) if not common.port_in_use(p)), None)
server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Stub)
threading.Thread(target=server.serve_forever, daemon=True).start()
py("pass")
check("nothing is removed while a check browser is listening", len(entries()) == 4, entries())
server.shutdown(); server.server_close()
py("pass")
check("the next run removes what an ended run left, in profiles, work and tmp", entries() == ["work\\mine-%d-abcdef" % os.getpid()] or entries() == ["work/mine-%d-abcdef" % os.getpid()], entries())
common.remove(root / "work" / ("mine-%d-abcdef" % os.getpid()))
(root / "work" / ("old-%d-abcdef" % dead)).mkdir()
node("0")
check("the Node helper removes what an ended run left", entries() == [], entries())

# ---- a folder that is not available stops the run before anything is written
gone = missing_drive() + "no_such_folder" + os.sep + "checks"
before = sorted(p.name for p in common.CHECKS.iterdir())
for name, run in (("a Python check", py("pass", **{common.CHECKS_ENV: gone})), ("a Node check", node("0", **{common.CHECKS_ENV: gone}))):
    check("%s stops with the message when the drive is missing" % name, run.returncode != 0 and "is not available" in run.stderr and gone in run.stderr, (run.returncode, run.stderr))
check("nothing was written when the drive is missing", not Path(gone).exists() and sorted(p.name for p in common.CHECKS.iterdir()) == before, before)
parent_gone = str(common.CHECKS / "no_such_parent" / "checks")
run = py("pass", **{common.CHECKS_ENV: parent_gone})
check("a missing parent folder stops the run too, and is not created", run.returncode != 0 and "is not available" in run.stderr and not (common.CHECKS / "no_such_parent").exists(), (run.returncode, run.stderr))

# ---- no script writes anywhere else
SIBLINGS = {p.stem for p in HERE.glob("*.py")}
bad_write, bad_bytecode = [], []
for path in sorted(HERE.glob("*.py")):
    source = path.read_text(encoding="utf-8")
    if path.name not in ("common.py", "checks_dir_check.py") and re.search(r"tempfile\.(mkdtemp|mkstemp|TemporaryDirectory|NamedTemporaryFile|gettempdir)|\btempfile\b.*import", source):
        bad_write.append(path.name)
    imports = [n for n in ast.parse(source).body if isinstance(n, (ast.Import, ast.ImportFrom))]
    first_sibling = next((n.lineno for n in imports if any(a.name.split(".")[0] in SIBLINGS for a in getattr(n, "names", [])) or (isinstance(n, ast.ImportFrom) and (n.module or "").split(".")[0] in SIBLINGS)), None)
    flag = re.search(r"^sys\.dont_write_bytecode = True", source, re.M)
    if first_sibling and not (flag and source[:flag.start()].count("\n") + 1 < first_sibling):
        bad_bytecode.append(path.name)
for path in sorted(HERE.glob("*.mjs")):
    if path.name != "checks_dir.mjs" and re.search(r"mkdtempSync|tmpdir\(\)|os\.tmpdir", path.read_text(encoding="utf-8")):
        bad_write.append(path.name)
check("no script makes a temporary folder or file outside the helpers", not bad_write, bad_write)
check("every script that imports another script of this folder turns bytecode off first", not bad_bytecode, bad_bytecode)

print("%d of %d checks passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
