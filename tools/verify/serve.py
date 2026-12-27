"""Static server for the site, and a place for a page to post a file to.

    python serve.py PORT [--root DIR]

  POST /__snap/<label>/<name>   saved to <checks folder>/snaps/<label>/<name>.json
  anything else                 served from --root (default: the site folder),
                                with Cache-Control: no-store
"""
import sys
sys.dont_write_bytecode = True
import argparse
import http.server
import re
import sys

from common import SITE, SNAPS

ROOT = SITE


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass

    def do_POST(self):
        m = re.fullmatch(r"/__snap/([\w-]+)/([\w-]+)", self.path)
        if not m:
            self.send_response(404)
            self.end_headers()
            return
        label, name = m.groups()
        data = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        folder = SNAPS / label
        folder.mkdir(parents=True, exist_ok=True)
        (folder / (name + ".json")).write_bytes(data)
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")


def main():
    global ROOT
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("port", type=int)
    ap.add_argument("--root", default=str(SITE), help="folder to serve (default: the site folder)")
    args = ap.parse_args()
    from pathlib import Path
    ROOT = Path(args.root).resolve()
    if not ROOT.is_dir():
        sys.exit("not a folder: %s" % ROOT)
    print("serving %s on http://127.0.0.1:%d" % (ROOT, args.port))
    http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
