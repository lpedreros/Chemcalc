"""Loaded by every Python process that has this folder on PYTHONPATH (full_run.py sets it). When CHEMCALC_TRACE_DIR is set, the process writes
<pid>-<hex>.json there when it ends: {check, argv, read, listed, written}, with repository-relative paths; a listed folder is `dir/*`.
read_trace.mjs writes the same file for Node."""
import os
import sys

_folder = os.environ.get("CHEMCALC_TRACE_DIR")
if _folder:
    import atexit
    import json
    import secrets

    _root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))) + os.sep
    _fold = (lambda p: p.lower()) if os.name == "nt" else (lambda p: p)
    _seen = {"read": set(), "listed": set(), "written": set()}
    _known = {}

    def _rel(path):
        if isinstance(path, bytes):
            path = os.fsdecode(path)
        if not isinstance(path, str):
            return None
        if path not in _known:
            full = os.path.abspath(path)
            found = full[len(_root):].replace(os.sep, "/") if _fold(full).startswith(_fold(_root)) else None
            _known[path] = None if found is None or found.startswith(".git/") or "__pycache__" in found or "node_modules/" in found else found
        return _known[path]

    def _hook(event, args):
        if event == "open":
            where = _rel(args[0])
            if where is None:
                return
            mode, flags = args[1], args[2]
            writes = any(c in mode for c in "wax+") if isinstance(mode, str) else bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND))
            _seen["written" if writes else "read"].add(where)
        elif event in ("os.listdir", "os.scandir") and args and args[0] is not None:
            where = _rel(args[0])
            if where is not None:
                _seen["listed"].add(where + "/*")

    sys.addaudithook(_hook)

    def _write():
        main = _rel(sys.argv[0]) if sys.argv and sys.argv[0] else None
        if main:
            _seen["read"].add(main)
        os.makedirs(_folder, exist_ok=True)
        data = {"check": os.environ.get("CHEMCALC_TRACE_NAME", ""), "argv": sys.argv[:2], **{k: sorted(v) for k, v in _seen.items()}}
        with open(os.path.join(_folder, "%d-%s.json" % (os.getpid(), secrets.token_hex(3))), "w", encoding="utf-8") as f:
            f.write(json.dumps(data))

    atexit.register(_write)
