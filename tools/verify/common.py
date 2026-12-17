"""Shared paths and helpers for the verification tools.

Paths are resolved relative to this file. CHEMCALC_SITE points at a different site folder (default:
<repo>/testing).

Every file the checks write goes under one folder, CHEMCALC_CHECKS_DIR (default: the system temp folder plus
"chemcalc-checks"). Importing this module stops with a message when that variable names a folder whose drive or
parent is missing, then removes what earlier runs left in profiles/, work/ and tmp/. See checks_dir_check.py.
"""
import sys
sys.dont_write_bytecode = True
import atexit
import ctypes
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent      # tools/verify
REPO = HERE.parents[1]                      # repository root
SITE = Path(os.environ.get("CHEMCALC_SITE", REPO / "testing"))

CHECKS_ENV = "CHEMCALC_CHECKS_DIR"
DEVTOOLS_PORTS = tuple(range(9372, 9383))   # the ports the browser checks use
PER_RUN = ("profiles", "work", "tmp")       # folders whose entries each belong to one run
KEPT = ("snaps", "frozen")                  # folders filled by serve.py and freeze.py on request


def _user_value():
    """Windows: the value saved for the user, which a program started before it was saved does not have in its environment."""
    if os.name != "nt":
        return None
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
            return winreg.QueryValueEx(key, CHECKS_ENV)[0] or None
    except OSError:
        return None


def _resolve():
    value = os.environ.get(CHECKS_ENV) or _user_value()
    if not value:
        return Path(tempfile.gettempdir()) / "chemcalc-checks"
    os.environ[CHECKS_ENV] = value
    root = Path(value)
    if not root.parent.is_dir() or (root.exists() and not root.is_dir()):
        raise SystemExit("checks folder %s is not available (%s); nothing was written" % (root, CHECKS_ENV))
    return root


CHECKS = _resolve()
SNAPS = CHECKS / "snaps"                    # harness snapshots written by serve.py
FROZEN = CHECKS / "frozen"                  # trees written by freeze.py

_owned = []                                 # folders this process made and has not removed
_closers = []                               # run when the process ends


def git(*args, text=False):
    """Run git in the repo and return stdout (bytes, or str when text=True)."""
    out = subprocess.run(["git", "--no-optional-locks", *args], cwd=REPO, capture_output=True, check=True).stdout
    return out.decode("utf-8", "replace") if text else out


def site_rel(name=""):
    """Path of a site file relative to the repo root (for `git show REV:path`)."""
    try:
        base = SITE.resolve().relative_to(REPO)
    except ValueError:
        base = Path("testing")
    return (base / name).as_posix() if name else base.as_posix()


def read_site(name):
    return (SITE / name).read_text(encoding="utf-8", errors="replace")


def read_rev(rev, name):
    """Contents of a site file at a git revision ('WORKTREE' reads the working copy)."""
    if rev == "WORKTREE":
        return read_site(name)
    return git("show", "%s:%s" % (rev, site_rel(name)), text=True)


# ---- the checks folder ---------------------------------------------------------------------------------------------

def listening(port):
    """True if a browser answers on this DevTools port."""
    try:
        urllib.request.urlopen("http://127.0.0.1:%d/json/version" % port, timeout=1).close()
        return True
    except OSError:
        return False


def port_in_use(port):
    """True if something already holds this local port (binding it is instant, a connection to a closed port is not)."""
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
            return False
        except OSError:
            return True


def browsers_listening():
    return [port for port in DEVTOOLS_PORTS if port_in_use(port)]


def alive(pid):
    """True if a process with this id is running."""
    if os.name == "nt":
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = ctypes.c_void_p
        handle = kernel.OpenProcess(0x1000, False, pid)
        if not handle:
            return ctypes.get_last_error() == 5
        code = ctypes.c_ulong()
        kernel.GetExitCodeProcess(ctypes.c_void_p(handle), ctypes.byref(code))
        kernel.CloseHandle(ctypes.c_void_p(handle))
        return code.value == 259
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def size_of(path):
    path = Path(path)
    if path.is_file():
        return path.stat().st_size
    total = 0
    for folder, _, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(folder, name))
            except OSError:
                pass
    return total


def _writable(function, path, *_):
    os.chmod(path, 0o700)
    function(path)


def remove(path, seconds=10):
    """Delete a folder, retrying while something still holds a file in it. Returns None, or the error that remains."""
    path = Path(path)
    end = time.time() + seconds
    error = None
    while True:
        try:
            if sys.version_info >= (3, 12):
                shutil.rmtree(path, onexc=_writable)
            else:
                shutil.rmtree(path, onerror=_writable)
        except FileNotFoundError:
            pass
        except OSError as e:
            error = e
        if not path.exists():
            if path in _owned:
                _owned.remove(path)
            return None
        if time.time() > end:
            return error or OSError("still there")
        time.sleep(0.5)


def make_dir(kind, prefix=""):
    """A new empty folder under the checks folder (kind: profiles, work or tmp), removed when this process ends."""
    parent = CHECKS / kind
    parent.mkdir(parents=True, exist_ok=True)
    path = parent / ("%s%d-%s" % (prefix, os.getpid(), secrets.token_hex(3)))
    path.mkdir()
    _owned.append(path)
    return path


def on_exit(function):
    """Run function when this process ends, however it ends."""
    _closers.append(function)


def left_behind(paths):
    """Print one failing line for each path that is still there; returns how many."""
    count = 0
    for path in paths:
        print("FAIL  left behind: %s, %.1f MB" % (path, size_of(path) / 1e6), flush=True)
        count += 1
    return count


def release():
    """Stop what this process started and remove the folders it made."""
    while _closers:
        function = _closers.pop()
        try:
            function()
        except Exception as e:      # a closer that fails is reported by the folders it leaves
            print("close failed: %s" % e, flush=True)
    for path in list(_owned):
        remove(path)


def _finish():
    release()
    if left_behind(_owned):
        sys.stdout.flush()
        os._exit(1)


def _stop(number, frame):
    raise SystemExit(128 + number)


def _entries(kind):
    folder = CHECKS / kind
    return sorted(folder.iterdir()) if folder.is_dir() else []


def owner(entry):
    """Process id in a run folder's name, or None."""
    found = re.search(r"(\d+)-[0-9a-f]{6}$", entry.name)
    return int(found.group(1)) if found else None


def sweep():
    """Remove what runs that have ended left in profiles/, work/ and tmp/; nothing is removed while a check browser is up.
    Returns the paths that could not be removed."""
    if browsers_listening():
        return []
    failed = []
    for kind in PER_RUN:
        for entry in _entries(kind):
            pid = owner(entry)
            if pid is not None and alive(pid):
                continue
            if remove(entry):
                failed.append(entry)
    return failed


def leftovers():
    """Entries in the per-run folders that no running process owns."""
    return [e for kind in PER_RUN for e in _entries(kind) if not ((pid := owner(e)) is not None and alive(pid))]


def child_env(**extra):
    """Environment for a program the check starts: its temporary files go to a folder of its own under the checks folder."""
    tmp = make_dir("tmp", "t-")
    return dict(os.environ, TEMP=str(tmp), TMP=str(tmp), TMPDIR=str(tmp), PYTHONDONTWRITEBYTECODE="1", **{CHECKS_ENV: str(CHECKS)}, **extra)


_job = None


def _kill_on_close(process):
    """Windows: ties a started program, and what it starts, to this process, so ending this process ends them too."""
    global _job
    if os.name != "nt":
        return
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)

    class Basic(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64), ("LimitFlags", wintypes.DWORD),
                    ("MinimumWorkingSetSize", ctypes.c_size_t), ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]

    class Counters(ctypes.Structure):
        _fields_ = [(n, ctypes.c_uint64) for n in ("ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                                                   "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

    class Extended(ctypes.Structure):
        _fields_ = [("Basic", Basic), ("Io", Counters), ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                    ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

    kernel.CreateJobObjectW.restype = wintypes.HANDLE
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    if _job is None:
        _job = kernel.CreateJobObjectW(None, None)
        info = Extended()
        info.Basic.LimitFlags = 0x2000          # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        kernel.SetInformationJobObject(_job, 9, ctypes.byref(info), ctypes.sizeof(info))
    kernel.AssignProcessToJobObject(_job, int(process._handle))


def start(command):
    """Start a program (a check's browser) that ends when this process ends, with its temporary files under the checks folder."""
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=child_env())
    _kill_on_close(process)
    return process


def check_browsers():
    """Process ids of running browsers that were started by a check (a DevTools port and a profile under the checks folder)."""
    if os.name != "nt":
        out = subprocess.run(["ps", "-eo", "pid,args"], capture_output=True, text=True).stdout
        return [int(l.split()[0]) for l in out.splitlines()[1:] if "--remote-debugging-port" in l and str(CHECKS) in l]
    script = ("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*--remote-debugging-port*' -and "
              "$_.CommandLine -like ('*' + $env:CHEMCALC_CHECKS_PROBE + '*') } | ForEach-Object { $_.ProcessId }")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True,
                         env=dict(os.environ, CHEMCALC_CHECKS_PROBE=str(CHECKS))).stdout
    return [int(x) for x in out.split()]


def _start():
    CHECKS.mkdir(exist_ok=True)
    atexit.register(_finish)
    for name in ("SIGTERM", "SIGBREAK"):
        if hasattr(signal, name):
            try:
                signal.signal(getattr(signal, name), _stop)
            except ValueError:      # not the main thread
                pass
    if left_behind(sweep()):
        sys.exit(1)


_start()
