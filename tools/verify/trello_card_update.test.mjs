// The pure helpers behind "update the card this estimate is already on" in testing/trello.js.   node --test tools/verify/trello_card_update.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../testing/trello.js', import.meta.url), 'utf8');
const a = src.indexOf('/* -- Updating the card an estimate is already on: pure helpers');
const b = src.indexOf('/* -- Updating the card: the calls');
assert.ok(a > 0 && b > a, 'helper section found in trello.js');
const ctx = vm.createContext({});
vm.runInContext(src.slice(a, b), ctx);
const plain = (v) => JSON.parse(JSON.stringify(v));

const att = (id, name, date = '2026-12-01') => ({ id, name, date });
const plan = (list, number = 'EST-1', own = []) => plain(ctx._cardVersionPlan(list, number, own));

test('first update: the plain PDF becomes V1 and the new copy is version 2', () => {
  assert.deepEqual(plan([att('a1', 'Ada - EST-1.pdf')]), { renames: [{ id: 'a1', from: 'Ada - EST-1.pdf', to: 'Ada - EST-1 V1.pdf' }], version: 2 });
});
test('later updates number on from the highest V already there', () => {
  const p = plan([att('a1', 'Ada - EST-1 V1.pdf'), att('a2', 'Ada - EST-1 V4.pdf'), att('a3', 'Ada - EST-1.pdf')]);
  assert.deepEqual(p, { renames: [{ id: 'a3', from: 'Ada - EST-1.pdf', to: 'Ada - EST-1 V5.pdf' }], version: 6 });
});
test('several unversioned PDFs (other views) each get their own number, oldest first', () => {
  const p = plan([att('a2', 'Ada - EST-1 (Itemized).pdf', '2026-12-05'), att('a1', 'Ada - EST-1.pdf', '2026-12-02')]);
  assert.deepEqual(p.renames.map((r) => r.to), ['Ada - EST-1 V1.pdf', 'Ada - EST-1 (Itemized) V2.pdf']);
  assert.equal(p.version, 3);
});
test('nothing else is touched: photos, other estimates, a longer number that starts the same, other PDFs', () => {
  const p = plan([att('p', 'EST-1 photo.jpg'), att('o', 'Ada - EST-10.pdf'), att('q', 'Ada - XEST-1.pdf'), att('r', 'Warranty.pdf'), att('s', 'Ada - EST-12 V9.pdf')]);
  assert.deepEqual(p, { renames: [], version: 1 });
});
test('a file name whose number was cut off by the 100 character limit still matches the name this estimate is sent under', () => {
  const p = plan([att('a1', 'A very long client - boat.pdf'), att('a2', 'A very long client - boat V1.pdf')], 'EST-1', ['A very long client - boat.pdf']);
  assert.deepEqual(p.renames.map((r) => r.to), ['A very long client - boat V2.pdf']);
});
test('an estimate with no number matches only its own file names', () => {
  assert.deepEqual(plan([att('a1', 'Ada.pdf'), att('a2', 'Other.pdf')], '', ['Ada.pdf']).renames.map((r) => r.id), ['a1']);
});

const desc = (o = {}) => {
  const d = { number: 'EST-1', date: '2026-12-01', until: '2026-12-11', client: 'Ada Lovelace', contact: null, phone: '555-0100', email: 'ada@example.test', vessel: '2004 Robalo R240',
    boat: 'Spyder', boatNumber: '7', hin: 'HIN123', total: '$1,000.00', scope: 'Repair the keel.\nPaint it.', tasks: [['Keel', '4.0'], ['Paint', '2.5']], ...o };
  return ['**Estimate:** ' + d.number, '**Date:** ' + d.date, '**Valid Until:** ' + d.until, '', '**Client:** ' + d.client]
    .concat(d.contact ? ['**Contact:** ' + d.contact] : [], ['**Phone:** ' + d.phone, '**Email:** ' + d.email, '', '**Vessel:** ' + d.vessel],
      d.boat ? ['**Boat Name:** ' + d.boat] : [], d.boatNumber ? ['**Boat #:** ' + d.boatNumber] : [],
      ['**HIN:** ' + d.hin, '', '**Total:** ' + d.total, '', '**Scope of Work:**', d.scope], d.tasks.map(([n, h]) => `- ${n} (${h} hrs)`),
      ['', '[View Estimate on ChemCalc](https://chemcalc.co/estimate.html?draft=x)']).join('\n');
};
const changes = (x, y) => plain(ctx._cardChanges(x, y));

test('identical descriptions: no differences (line endings and trailing spaces are not differences)', () => {
  assert.deepEqual(changes(desc(), desc()), []);
  assert.deepEqual(changes(desc().replace(/\n/g, '\r\n'), desc() + '\n'), []);
});
test('total, tasks and scope', () => {
  assert.deepEqual(changes(desc(), desc({ total: '$1,250.00', scope: 'Repair the keel only.', tasks: [['Keel', '6.0'], ['Buff', '1.0']] })),
    ['Total: $1,000.00 → $1,250.00', 'Task hours: Keel 4.0 → 6.0', 'Task added: Buff (1.0 hrs)', 'Task removed: Paint (2.5 hrs)', 'Scope of work changed']);
});
test('each of the listed details', () => {
  const fields = [['client', 'Grace Hopper', 'Client: Ada Lovelace → Grace Hopper'], ['contact', 'Bob', 'Contact: (blank) → Bob'], ['phone', '555-0199', 'Phone: 555-0100 → 555-0199'],
    ['email', 'g@example.test', 'Email: ada@example.test → g@example.test'], ['vessel', '2005 Robalo', 'Vessel: 2004 Robalo R240 → 2005 Robalo'], ['boat', '', 'Boat name: Spyder → (blank)'],
    ['boatNumber', '8', 'Boat #: 7 → 8'], ['hin', 'HIN999', 'HIN: HIN123 → HIN999'], ['date', '2026-12-13', 'Estimate date: 2026-12-01 → 2026-12-13'],
    ['until', '2026-12-23', 'Valid until: 2026-12-11 → 2026-12-23'], ['number', 'EST-2', 'Estimate number: EST-1 → EST-2']];
  for (const [key, value, line] of fields) assert.deepEqual(changes(desc(), desc({ [key]: value })), [line], key);
});
test('two tasks with the same name are matched in order; a scope line that is a list item stays in the scope', () => {
  assert.deepEqual(changes(desc({ tasks: [['Sand', '1.0'], ['Sand', '2.0']] }), desc({ tasks: [['Sand', '1.0']] })), ['Task removed: Sand (2.0 hrs)']);
  assert.deepEqual(changes(desc({ scope: '- strip\n- fair' }), desc({ scope: '- strip\n- fair' })), []);
  assert.deepEqual(changes(desc({ scope: '- strip' }), desc({ scope: '- fair' })), ['Scope of work changed']);
});
test('a description that is not in the format (edited by hand, or empty) says so instead of inventing differences', () => {
  for (const old of ['', 'Call Ada on Monday', null]) assert.deepEqual(changes(old, desc()), ['The card’s earlier description could not be read, so the changes are not listed.']);
});
test('the note: with changes, with none, and within Trello\'s limit', () => {
  assert.equal(ctx._cardComment('December 13, 2026', '2:41 PM', 'Leo', 2, 'Ada - EST-1.pdf', ['Ada - EST-1 V1.pdf'], ['Total: $1 → $2', 'Scope of work changed']),
    'Estimate updated December 13, 2026 at 2:41 PM by Leo (version 2).\nUse for final billing: Ada - EST-1.pdf. Previous version(s): Ada - EST-1 V1.pdf. Changes since the last version:\n- Total: $1 → $2\n- Scope of work changed');
  assert.equal(ctx._cardComment('December 13, 2026', '9:05 AM', '', 1, 'Ada.pdf', [], []),
    'Estimate updated December 13, 2026 at 9:05 AM (version 1).\nUse for final billing: Ada.pdf. Previous version(s): none. Changes since the last version:\nNo changes found in the totals, tasks or details; the PDF was resent.');
  assert.equal(ctx._cardComment('d', 't', 'w', 1, 'x.pdf', [], Array(2000).fill('Task added: something (1.0 hrs)')).length, 16384);
});
test('"not switched on yet" is only the deployed function\'s unknown action (or a 400 naming a new action)', () => {
  const off = (status, message) => ctx._trelloUpdatesOff({ status, message });
  assert.equal(off(400, 'Unknown action.'), true);
  assert.equal(off(400, 'cardState is not supported'), true);
  for (const [s, m] of [[500, 'Unknown action.'], [400, 'The card to update was not recognized.'], [502, 'Trello could not find that card.'], [409, 'Trello is not connected.'], [undefined, 'Unknown action.']]) assert.equal(off(s, m), false, `${s} ${m}`);
});

// The card's prices (the DMG Clock app builds bills from this text), the sum check, and who updated the card and when
const fromSource = (file, name) => new RegExp('function ' + name + '\\([\\s\\S]*?\\n}\\r?\\n').exec(readFileSync(new URL('../../testing/' + file, import.meta.url), 'utf8'))[0];
vm.runInContext(fromSource('estimate.js', 'fmtCurrency') + fromSource('auth.js', 'estimateClientName'), ctx);

const data = (o = {}) => ({ estimateNumber: 'EST-1', estimateDate: '2026-12-01', estimateValidUntil: '2026-12-11', clientFirst: 'Ada', clientLast: 'Lovelace', grandTotal: 536.12,
  scopeNotes: 'Repair the keel.', tasks: [{ name: 'Keel', rows: [{ hours: 1.3 }] }, { name: 'Gel coat', rows: [{ hours: 2.75 }] }], ...o });
const money = (o = {}) => ({ taskPrices: [110.5, 233.75], materials: 191.87, rate: 85, ...o });
const card = (d = data(), m = money()) => ctx._cardDescription(d, m, 'https://chemcalc.co/estimate.html?draft=x');

test('the card carries each task price, the rate and the materials, and reads back', () => {
  const text = card();
  assert.ok(text.includes('\n**Total:** $536.12\n**Rate:** $85.00/hr\n**Materials:** $191.87\n\n**Scope of Work:**\nRepair the keel.\n- Keel (1.3 hrs): $110.50\n- Gel coat (2.8 hrs): $233.75\n\n'), text);
  const read = plain(ctx._cardDescParse(text));
  assert.deepEqual([read.fields.Rate, read.fields.Materials, read.scope], ['$85.00/hr', '$191.87', 'Repair the keel.']);
  assert.deepEqual(read.tasks, [{ name: 'Keel', hours: '1.3', price: '$110.50' }, { name: 'Gel coat', hours: '2.8', price: '$233.75' }]);
});
test('changes between priced cards: task price, rate and materials, only when they changed', () => {
  assert.deepEqual(changes(card(), card()), []);
  assert.deepEqual(changes(card(), card(data({ grandTotal: 504.5 }), money({ taskPrices: [117, 247.5], materials: 140, rate: 90 }))),
    ['Total: $536.12 → $504.50', 'Rate: $85.00/hr → $90.00/hr', 'Materials: $191.87 → $140.00', 'Task price: Keel $110.50 → $117.00', 'Task price: Gel coat $233.75 → $247.50']);
  assert.deepEqual(changes(card(), card(data({ grandTotal: 546.12 }), money({ materials: 201.87 }))), ['Total: $536.12 → $546.12', 'Materials: $191.87 → $201.87']);
});
test('a card from before has no price, rate or materials to compare', () => {
  const old = desc({ number: 'EST-1', total: '$536.12', scope: 'Repair the keel.', tasks: [['Keel', '1.3'], ['Gel coat', '2.8']], contact: null, phone: '', email: '', vessel: '', boat: '', boatNumber: '', hin: '', client: 'Ada Lovelace' });
  assert.deepEqual(changes(old, card()), []);
});
test('the sum check: quiet when it adds up to the cent; otherwise the four amounts', () => {
  assert.equal(ctx._cardSumProblem(data(), money()), '');
  assert.equal(ctx._cardSumProblem(data({ grandTotal: 0.3, tasks: [{ name: 'A' }, { name: 'B' }] }), money({ taskPrices: [0.1, 0.2], materials: 0 })), '');
  const off = ctx._cardSumProblem(data(), money({ materials: 191.86 }));
  for (const part of ['would not add up', 'Task prices: $344.25', 'Materials: $191.86', 'Estimate total: $536.12', 'Difference: $0.01']) assert.ok(off.includes(part), part + ' in ' + off);
  assert.ok(!off.includes('no name'));
});
test('the sum check: a price on a task with no name stops it and says so; a free one does not', () => {
  const unnamed = data({ grandTotal: 706.12, tasks: [...data().tasks, { name: '' }] });
  const msg = ctx._cardSumProblem(unnamed, money({ taskPrices: [110.5, 233.75, 170] }));
  assert.ok(msg.includes('A task with no name holds $170.00') && msg.includes('Difference: $170.00') && msg.includes('Task prices: $344.25'), msg);
  assert.equal(ctx._cardSumProblem(data({ tasks: [...data().tasks, { name: '' }] }), money({ taskPrices: [110.5, 233.75, 0] })), '');
});
test('who: the greeting\'s first name, else the business name, else the start of the email', () => {
  assert.equal(ctx._cardWho({ full_name: 'Leo Tester', biz_name: 'Test Marine' }, { email: 'p@example.test' }), 'Leo');
  assert.equal(ctx._cardWho({ full_name: '  ', biz_name: 'Test Marine' }, { email: 'p@example.test' }), 'Test Marine');
  assert.equal(ctx._cardWho({}, { email: 'person@example.test' }), 'person');
  assert.equal(ctx._cardWho(null, null), '');
});
test('the time reads like 2:41 PM, with plain spaces', () => {
  assert.equal(ctx._cardTime(new Date(2026, 11, 14, 14, 41)), '2:41 PM');
  assert.equal(ctx._cardTime(new Date(2026, 11, 14, 9, 5)), '9:05 AM');
});
