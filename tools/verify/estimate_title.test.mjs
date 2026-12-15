// node --test tools/verify/estimate_title.test.mjs
// Loads the real helpers from testing/auth.js by name (no copy of the logic here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const authPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'testing', 'auth.js');
const src = readFileSync(authPath, 'utf8');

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

const NAMES = ['estimateClientName', 'estimateTitle', 'estimateFileName', 'estimateHistoryLine'];
const ctx = vm.createContext({});
const missing = [];
for (const n of NAMES) {
  const fn = extractFunction(src, n);
  if (fn) vm.runInContext(fn, ctx); else missing.push(n);
}
const call = (n, ...a) => {
  assert.equal(missing.length, 0, 'not defined in testing/auth.js: ' + missing.join(', '));
  return ctx[n](...a);
};
const FILE_OK = /^[A-Za-z0-9 ._()&,'+-]{1,120}\.pdf$/;

// company | first | last | boat name | make | model | HIN | estimate # => title; history row
const REAL = [
  ['Atlantic Marine', '', '', '', 'Pathfinder', '', '', 'DMG-20261204-3656', 'Atlantic Marine - Pathfinder - DMG-20261204-3656', 'Atlantic Marine - Pathfinder'],
  ['Atlantic Marine', '', '', '', 'Sportsman', '232', 'SMNFS101F425', 'DMG-20261204-4473', 'Atlantic Marine - Sportsman - SMNFS101F425 - DMG-20261204-4473', 'Atlantic Marine - Sportsman 232'],
  ['Atlantic Marine', '', '', '', 'Spyder', 'FX19', 'SVTZ9309J223', 'DMG-20261204-7790', 'Atlantic Marine - Spyder - SVTZ9309J223 - DMG-20261204-7790', 'Atlantic Marine - Spyder FX19'],
  ['Atlantic Marine ', '', '', '', 'Spyder', 'FX19', 'SVTZ9309J223', 'TE-20261204-6852', 'Atlantic Marine - Spyder - SVTZ9309J223 - TE-20261204-6852', 'Atlantic Marine - Spyder FX19'],
  ['Atlantic Marine ', '', '', '', 'Pathfinder', '', 'MVIPC105D999', 'TE-20261204-1175', 'Atlantic Marine - Pathfinder - MVIPC105D999 - TE-20261204-1175', 'Atlantic Marine - Pathfinder'],
  ['Atlantic Marine ', '', '', '', 'Sportsman', '232', 'SMNFS101F425', 'TE-20261204-9114', 'Atlantic Marine - Sportsman - SMNFS101F425 - TE-20261204-9114', 'Atlantic Marine - Sportsman 232'],
  ['Intercoastal Yacht Services', 'Andrew', 'Lafrinere', 'Found Joy', '', 'Cruisers Yachts', 'CRSXL141H921', 'TE-20261130-8280', 'Intercoastal Yacht Services - Found Joy - Cruisers Yachts - CRSXL141H921 - TE-20261130-8280', 'Intercoastal Yacht Services - Cruisers Yachts'],
  ['SENTINEL QA - delete me', '', '', '', '', '', '', 'EST-20261025-5327', 'SENTINEL QA - delete me - EST-20261025-5327', 'SENTINEL QA - delete me'],
  ['Red Line Marine', 'Kevin', 'Roberson', '', 'Armstrong', 'Motor Bracket Paint Touchup', '', 'TE-20261021-1564', 'Red Line Marine - Armstrong - TE-20261021-1564', 'Red Line Marine - Armstrong Motor Bracket Paint Touchup'],
  ['', 'Chris', 'Black', 'Liquid Gold', 'Boston Whaler', '', 'BWCE0892K324', 'TE-20260814-4217', 'Chris Black - Liquid Gold - Boston Whaler - BWCE0892K324 - TE-20260814-4217', 'Chris Black - Boston Whaler'],
  ['fairings marine group', 'Victor', 'Karnavas', '', 'Crab boat', 'crabby 22', '', 'TE-20260803-4027', 'fairings marine group - Crab boat - TE-20260803-4027', 'fairings marine group - Crab boat crabby 22'],
  ['Red Line Marine', 'Kevin', 'Roberson', '', 'Armstrong', 'Motor Bracket Paint Touchup', '', 'TE-20260719-4968', 'Red Line Marine - Armstrong - TE-20260719-4968', 'Red Line Marine - Armstrong Motor Bracket Paint Touchup'],
];
const toD = (r) => ({ clientCompany: r[0], clientFirst: r[1], clientLast: r[2], boatName: r[3], boatMake: r[4], boatModel: r[5], boatHIN: r[6], estimateNumber: r[7] });

REAL.forEach((r, i) => {
  test('real estimate ' + (i + 1) + ': title', () => assert.equal(call('estimateTitle', toD(r)), r[8]));
  test('real estimate ' + (i + 1) + ': history row', () => assert.equal(call('estimateHistoryLine', r[0], r[1], r[2], r[4], r[5]), r[9]));
  test('real estimate ' + (i + 1) + ': file name', () => {
    const f = call('estimateFileName', toD(r));
    assert.equal(f, r[8] + '.pdf');
    assert.match(f, FILE_OK);
  });
});

test('Boat # present', () => assert.equal(
  call('estimateTitle', { clientCompany: 'Atlantic Marine', boatMake: 'Sportsman', boatNumber: 'SP156', boatHIN: 'SMNGT129J627', estimateNumber: 'DMG-1' }),
  'Atlantic Marine - Sportsman - SP156 - SMNGT129J627 - DMG-1'));
test('everything blank', () => {
  assert.equal(call('estimateTitle', {}), 'Estimate');
  assert.equal(call('estimateHistoryLine', '', '', '', '', ''), '');
});
test('only an estimate number', () => assert.equal(call('estimateTitle', { estimateNumber: 'E-9' }), 'E-9'));
test('null and undefined for every field', () => {
  const nulls = { clientCompany: null, clientFirst: null, clientLast: null, boatName: null, boatMake: null, boatModel: null, boatNumber: null, boatHIN: null, estimateNumber: null };
  assert.equal(call('estimateTitle', nulls), 'Estimate');
  assert.equal(call('estimateTitle', undefined), 'Estimate');
  assert.equal(call('estimateTitle', null), 'Estimate');
  assert.equal(call('estimateHistoryLine', null, undefined, null, undefined, null), '');
  assert.equal(call('estimateFileName', undefined), 'Estimate.pdf');
});
test('make and model both present: title uses the make, history uses both', () => {
  const d = { clientCompany: 'Acme', boatMake: 'Sea Ray', boatModel: 'Sundancer' };
  assert.equal(call('estimateTitle', d), 'Acme - Sea Ray');
  assert.equal(call('estimateHistoryLine', 'Acme', '', '', 'Sea Ray', 'Sundancer'), 'Acme - Sea Ray Sundancer');
});
test('estimate name box, year and model are not in the title', () => {
  assert.equal(call('estimateTitle', { clientCompany: 'Acme', estimateName: 'Hull job', boatYear: '2019', boatMake: 'Sea Ray', boatModel: 'Sundancer', estimateNumber: 'E-1' }), 'Acme - Sea Ray - E-1');
});
test('history row: boat only, client only', () => {
  assert.equal(call('estimateHistoryLine', '', '', '', 'Sea Ray', 'Sundancer'), 'Sea Ray Sundancer');
  assert.equal(call('estimateHistoryLine', '', 'Chris', 'Black', '', ''), 'Chris Black');
});
test('file name: Itemized suffix', () => assert.equal(call('estimateFileName', toD(REAL[2]), 'Itemized'), REAL[2][8] + ' (Itemized).pdf'));
test('file name: slash, hash, quotes and an accented letter', () => {
  const f = call('estimateFileName', { clientCompany: 'Smith/Jones #5 "Dock"', boatName: 'Caf\u00e9', estimateNumber: 'E-1' });
  assert.match(f, FILE_OK);
  assert.ok(!/[/#"\u00e9]/.test(f), f);
  assert.ok(!/  /.test(f), f);
  assert.equal(f, 'Smith Jones 5 Dock - Cafe - E-1.pdf');
});
test('file name: 300-character title still matches with the suffix', () => {
  const f = call('estimateFileName', { clientCompany: 'A'.repeat(300), estimateNumber: 'E-1' }, 'Itemized');
  assert.match(f, FILE_OK);
  assert.ok(f.length <= 120, String(f.length));
  assert.ok(f.endsWith(' (Itemized).pdf'));
});
test('file name: a title that sanitises to nothing', () => assert.equal(call('estimateFileName', { clientCompany: '###' }), 'Estimate.pdf'));

// The file name before the estimate number was kept (a plain cut at 100 characters): every title of 100 characters or fewer must still give exactly this.
const oldFileName = (d, suffix) => {
  let base = call('estimateTitle', d).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ._()&,'+-]/g, ' ').replace(/ {2,}/g, ' ')
    .replace(/^[ .]+|[ .]+$/g, '').slice(0, 100).replace(/^[ .]+|[ .]+$/g, '');
  if (!base) base = 'Estimate';
  const tag = String(suffix == null ? '' : suffix).trim();
  return base + (tag ? ' (' + tag + ')' : '') + '.pdf';
};
test('guard: every title in these tests of 100 characters or fewer gives exactly the file name it gave before', () => {
  const titles = REAL.map(toD).concat([
    { clientCompany: 'Atlantic Marine', boatMake: 'Sportsman', boatNumber: 'SP156', boatHIN: 'SMNGT129J627', estimateNumber: 'DMG-1' },
    { clientCompany: 'Smith/Jones #5 "Dock"', boatName: 'Caf\u00e9', estimateNumber: 'E-1' }, { clientCompany: '###' }, { estimateNumber: 'E-9' }, {}, undefined, null,
    { clientCompany: 'A'.repeat(100) }, { clientCompany: 'A'.repeat(88), estimateNumber: 'DMG-20261204-3656' }]);
  let n = 0;
  for (const d of titles) for (const sfx of [undefined, '', 'Itemized', 'Internal']) {
    const was = oldFileName(d, sfx), now = call('estimateFileName', d, sfx);
    const shortTitle = call('estimateTitle', d).length <= 100;
    if (shortTitle) { assert.equal(now, was, JSON.stringify(d)); n++; }
  }
  assert.ok(n >= 40, 'compared ' + n);
});
test('a 150-character title is shortened before " - <estimate number>": at most 100 characters, still ending with the number', () => {
  const d = { clientCompany: 'Intercoastal Yacht Services and Marine Fabrication of the Treasure Coast', boatName: 'Found Joy of Stuart', boatMake: 'Cruisers Yachts', boatHIN: 'CRSXL141H921', estimateNumber: 'TE-20261130-8280' };
  assert.ok(call('estimateTitle', d).length > 130);
  const f = call('estimateFileName', d);
  const stem = f.slice(0, -4);
  assert.ok(stem.length <= 100 && stem.endsWith(' - TE-20261130-8280'), stem + ' ' + stem.length);
  assert.ok(stem.startsWith('Intercoastal Yacht Services'), stem);
  assert.match(f, FILE_OK);
  assert.ok(stem.length >= 95, String(stem.length));
});
test('with " (Itemized)" and " V999" the shortened name stays inside the function\'s 120-character rule', () => {
  const f = call('estimateFileName', { clientCompany: 'A'.repeat(300), boatHIN: 'B'.repeat(40), estimateNumber: 'DMG-20261204-3656' }, 'Itemized');
  const withVersion = f.replace(/\.pdf$/, ' V999.pdf');
  assert.match(withVersion, FILE_OK);
  assert.ok(withVersion.length <= 120, String(withVersion.length));
  assert.ok(f.endsWith(' - DMG-20261204-3656 (Itemized).pdf'), f);
});
test('an estimate number that is not in the title, or longer than the limit, falls back to the plain cut', () => {
  assert.equal(call('estimateFileName', { clientCompany: 'A'.repeat(150) }), 'A'.repeat(100) + '.pdf');
  assert.equal(call('estimateFileName', { clientCompany: 'A'.repeat(150), estimateNumber: 'N'.repeat(120) }), oldFileName({ clientCompany: 'A'.repeat(150), estimateNumber: 'N'.repeat(120) }));
});
