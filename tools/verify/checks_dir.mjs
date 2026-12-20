// The folder every Node check writes to: CHEMCALC_CHECKS_DIR, or the system temp folder plus "chemcalc-checks" when it is not set.
// Importing this file stops with a message when the variable names a folder whose drive or parent is missing, then removes what
// earlier runs left in profiles/, work/ and tmp/ (nothing is removed while a check browser is up).
// workDir() makes a folder that is removed when the process ends, however it ends; one that cannot be removed is printed as a failing line.
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';

export const ENV = 'CHEMCALC_CHECKS_DIR';
const [PORT_LOW, PORT_HIGH] = (process.env.CHEMCALC_DEVTOOLS_PORTS || '9372-9411').split('-').map(Number);
const PORTS = Array.from({ length: PORT_HIGH - PORT_LOW + 1 }, (_, i) => PORT_LOW + i);
const PER_RUN = ['profiles', 'work', 'tmp'];

// Windows: the value saved for the user, which a program started before it was saved does not have in its environment
function userValue() {
  if (process.platform !== 'win32') return '';
  const found = /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(spawnSync('reg', ['query', 'HKCU\\Environment', '/v', ENV], { encoding: 'utf8' }).stdout || '');
  return found ? found[1] : '';
}

function resolveChecks() {
  const value = process.env[ENV] || userValue();
  if (!value) return join(tmpdir(), 'chemcalc-checks');
  process.env[ENV] = value;
  if (!existsSync(dirname(value)) || (existsSync(value) && !statSync(value).isDirectory())) {
    console.error(`checks folder ${value} is not available (${ENV}); nothing was written`);
    process.exit(1);
  }
  return value;
}

export const CHECKS = resolveChecks();
const owned = [];

// binding a port is instant, a connection to a closed port is not
const inUse = (port) => new Promise((resolve) => {
  const server = createServer();
  server.once('error', () => resolve(true));
  server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)));
});

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

export function sizeOf(path) {
  let total = 0;
  try {
    const stat = statSync(path);
    if (!stat.isDirectory()) return stat.size;
    for (const name of readdirSync(path)) total += sizeOf(join(path, name));
  } catch { /* gone while measuring */ }
  return total;
}

/** Deletes a folder, retrying while something holds a file in it. Returns null, or the error that remains. */
export function removeTree(path) {
  let error = null;
  try { rmSync(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); } catch (e) { error = e; }
  if (!existsSync(path)) {
    const at = owned.indexOf(path);
    if (at !== -1) owned.splice(at, 1);
    return null;
  }
  return error || new Error('still there');
}

/** A new empty folder under the checks folder, removed when this process ends. */
export function workDir(prefix = '') {
  const parent = join(CHECKS, 'work');
  mkdirSync(parent, { recursive: true });
  const path = join(parent, `${prefix}${process.pid}-${randomBytes(3).toString('hex')}`);
  mkdirSync(path);
  owned.push(path);
  return path;
}

export const ownerOf = (name) => { const found = /(\d+)-[0-9a-f]{6}$/.exec(name); return found ? Number(found[1]) : null; };

/** Prints one failing line for each path that is still there; returns how many. */
export function leftBehind(paths) {
  for (const path of paths) console.log(`FAIL  left behind: ${path}, ${(sizeOf(path) / 1e6).toFixed(1)} MB`);
  return paths.length;
}

function release() {
  for (const path of [...owned]) removeTree(path);
  if (leftBehind(owned)) process.exitCode = 1;
}

async function sweep() {
  if ((await Promise.all(PORTS.map(inUse))).some(Boolean)) return;
  const failed = [];
  for (const kind of PER_RUN) {
    const folder = join(CHECKS, kind);
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) {
      const pid = ownerOf(name);
      if (pid !== null && alive(pid)) continue;
      if (removeTree(join(folder, name))) failed.push(join(folder, name));
    }
  }
  if (leftBehind(failed)) process.exit(1);
}

mkdirSync(CHECKS, { recursive: true });
process.on('exit', release);
for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGBREAK', 149]]) process.on(name, () => process.exit(code));
await sweep();
