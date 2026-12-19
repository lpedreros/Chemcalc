// Preloaded into a Node process (NODE_OPTIONS=--import=...) when CHEMCALC_TRACE_DIR is set. When the process ends it writes <pid>-<hex>.json
// there with the repository files it read and wrote, the folders it listed (`dir/*`, or `dir/**` when copied or listed recursively) and the
// modules it loaded, as repository-relative paths. trace/sitecustomize.py writes the same file for Python (full_run.py reads both).
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = process.env.CHEMCALC_TRACE_DIR;
if (folder) {
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url))) + path.sep;
  const seen = { read: new Set(), listed: new Set(), written: new Set() };
  const rel = (p) => {
    try {
      if (p instanceof URL) p = fileURLToPath(p);
      else if (Buffer.isBuffer(p)) p = p.toString();
      if (typeof p !== 'string') return null;
      if (p.startsWith('file://')) p = fileURLToPath(p);
      const full = path.resolve(p);
      if (!fold(full).startsWith(fold(root))) return null;
      const r = full.slice(root.length).split(path.sep).join('/');
      return r.startsWith('.git/') || r.includes('node_modules/') ? null : r;
    } catch { return null; }
  };
  const note = (kind, p, suffix = '') => { const r = rel(p); if (r !== null) seen[kind].add(kind === 'listed' ? r + suffix : r); };
  const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  const writing = (flags) => typeof flags === 'string' ? /[wax+]/.test(flags) : typeof flags === 'number' && (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND)) !== 0;
  const wrap = (obj, name, before) => {
    const original = obj[name];
    if (typeof original !== 'function') return;
    obj[name] = function (...args) { try { before(...args); } catch { /* tracing never changes what the program does */ } return original.apply(this, args); };
  };
  for (const target of [fs, fs.promises]) {
    for (const name of ['readFileSync', 'readFile', 'createReadStream']) wrap(target, name, (p) => note('read', p));
    for (const name of ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'createWriteStream']) wrap(target, name, (p) => note('written', p));
    for (const name of ['openSync', 'open']) wrap(target, name, (p, flags) => note(writing(flags) ? 'written' : 'read', p));
    for (const name of ['readdirSync', 'readdir']) wrap(target, name, (p, o) => note('listed', p, o && typeof o === 'object' && o.recursive ? '/**' : '/*'));
    for (const name of ['cpSync', 'cp']) wrap(target, name, (from, to) => { if (isDir(from)) note('listed', from, '/**'); else note('read', from); note('written', to); });
    for (const name of ['copyFileSync', 'copyFile']) wrap(target, name, (from, to) => { note('read', from); note('written', to); });
  }
  syncBuiltinESMExports();
  registerHooks({
    load(url, context, nextLoad) { if (url.startsWith('file:')) note('read', url); return nextLoad(url, context); },
  });
  process.on('exit', () => {
    try {
      fs.mkdirSync(folder, { recursive: true });
      const data = { check: process.env.CHEMCALC_TRACE_NAME || '', argv: process.argv.slice(1, 3).map((a) => path.basename(a)), ...Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v].sort()])) };
      fs.writeFileSync(path.join(folder, `${process.pid}-${randomBytes(3).toString('hex')}.json`), JSON.stringify(data));
    } catch { /* nothing to report to */ }
  });
}
