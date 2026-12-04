// node --test tools/verify/client_name.test.mjs
// Loads the real estimateClientName from testing/auth.js (by name, no copy of the logic here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const authPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'testing', 'auth.js');
const src = readFileSync(authPath, 'utf8');

// Cut the function's source out of auth.js by matching its braces.
function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start === -1) return null;
  const open = source.indexOf('{', source.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  return null;
}

const fnSrc = extractFunction(src, 'estimateClientName');
const ctx = vm.createContext({});
if (fnSrc) vm.runInContext(fnSrc, ctx);
const name = (...a) => {
  assert.ok(fnSrc, 'estimateClientName is not defined in testing/auth.js');
  return ctx.estimateClientName(...a);
};

test('company only', () => assert.equal(name('Atlantic Marine', '', ''), 'Atlantic Marine'));
test('company with a trailing space', () => assert.equal(name('Atlantic Marine ', '', ''), 'Atlantic Marine'));
test('company and person together: company wins', () => assert.equal(name('Intercoastal Yacht Services', 'Andrew', 'Lafrinere'), 'Intercoastal Yacht Services'));
test('person only', () => assert.equal(name('', 'Chris', 'Black'), 'Chris Black'));
test('first name only', () => assert.equal(name('', 'Chris', ''), 'Chris'));
test('last name only', () => assert.equal(name('', '', 'Black'), 'Black'));
test('company of only spaces plus a person: person wins', () => assert.equal(name('   ', ' Chris ', ' Black '), 'Chris Black'));
test('all empty', () => assert.equal(name('', '', ''), ''));
test('undefined arguments', () => assert.equal(name(undefined, undefined, undefined), ''));
test('null arguments', () => assert.equal(name(null, null, null), ''));
test('mixed null and undefined with a person', () => assert.equal(name(null, 'Chris', undefined), 'Chris'));
