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
  assert.deepEqual(plan([att('a1', 'Ada - EST-1.pdf')]), { renames: [{ id: 'a1', from: 'Ada - EST-1.pdf', to: 'Ada - EST-1 V1.pdf' }], version: 2, previous: ['Ada - EST-1 V1.pdf'] });
});
test('first update of a card made with a V1 PDF: nothing is renamed, the new copy is version 2, V1 is the previous version', () => {
  assert.deepEqual(plan([att('a1', 'Ada - EST-1 V1.pdf')]), { renames: [], version: 2, previous: ['Ada - EST-1 V1.pdf'] });
});
test('a card with no PDF of this estimate: the new copy is version 1', () => {
  assert.deepEqual(plan([]), { renames: [], version: 1, previous: [] });
});
test('later updates number on from the highest V already there', () => {
  const p = plan([att('a1', 'Ada - EST-1 V1.pdf'), att('a2', 'Ada - EST-1 V4.pdf'), att('a3', 'Ada - EST-1.pdf')]);
  assert.deepEqual(p, { renames: [{ id: 'a3', from: 'Ada - EST-1.pdf', to: 'Ada - EST-1 V5.pdf' }], version: 6, previous: ['Ada - EST-1 V1.pdf', 'Ada - EST-1 V4.pdf', 'Ada - EST-1 V5.pdf'] });
});
test('a PDF someone attached by hand with the number in the middle of its name is not this estimate\'s', () => {
  const p = plan([att('h', 'Invoice EST-1 notes.pdf'), att('h2', 'EST-1 notes V2.pdf'), att('a1', 'Ada - EST-1 V1.pdf')]);
  assert.deepEqual(p, { renames: [], version: 2, previous: ['Ada - EST-1 V1.pdf'] });
});
test('the Itemized and Internal copies end with the number before their label and count as this estimate\'s', () => {
  const p = plan([att('a1', 'Ada - EST-1 (Itemized) V1.pdf'), att('a2', 'Ada - EST-1 (Internal).pdf')]);
  assert.deepEqual(p.renames.map((r) => r.to), ['Ada - EST-1 (Internal) V2.pdf']);
  assert.equal(p.version, 3);
});
test('several unversioned PDFs (other views) each get their own number, oldest first', () => {
  const p = plan([att('a2', 'Ada - EST-1 (Itemized).pdf', '2026-12-05'), att('a1', 'Ada - EST-1.pdf', '2026-12-02')]);
  assert.deepEqual(p.renames.map((r) => r.to), ['Ada - EST-1 V1.pdf', 'Ada - EST-1 (Itemized) V2.pdf']);
  assert.equal(p.version, 3);
});
test('nothing else is touched: photos, other estimates, a longer number that starts the same, other PDFs', () => {
  const p = plan([att('p', 'EST-1 photo.jpg'), att('o', 'Ada - EST-10.pdf'), att('q', 'Ada - XEST-1.pdf'), att('r', 'Warranty.pdf'), att('s', 'Ada - EST-12 V9.pdf')]);
  assert.deepEqual(p, { renames: [], version: 1, previous: [] });
});
test('a file name whose number was cut off by the 100 character limit still matches the name this estimate is sent under', () => {
  const p = plan([att('a1', 'A very long client - boat.pdf'), att('a2', 'A very long client - boat V1.pdf')], 'EST-1', ['A very long client - boat.pdf']);
  assert.deepEqual(p.renames.map((r) => r.to), ['A very long client - boat V2.pdf']);
});
test('an estimate with no number matches only its own file names', () => {
  assert.deepEqual(plan([att('a1', 'Ada.pdf'), att('a2', 'Other.pdf')], '', ['Ada.pdf']).renames.map((r) => r.id), ['a1']);
});

test('every PDF name takes its number before .pdf', () => {
  assert.equal(ctx._cardPdfName('Ada - EST-1.pdf', 1), 'Ada - EST-1 V1.pdf');
  assert.equal(ctx._cardPdfName('Ada - EST-1 (Itemized).pdf', 12), 'Ada - EST-1 (Itemized) V12.pdf');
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
  assert.ok(text.includes('\n**Total:** $536.12\n**Rate:** $85.00/hr\n**Materials:** $191.87\n\n**Scope of Work:**\nRepair the keel.\n- Keel (1.3 hrs): $110.50\n- Gel coat (2.75 hrs): $233.75\n\n'), text);
  const read = plain(ctx._cardDescParse(text));
  assert.deepEqual([read.fields.Rate, read.fields.Materials, read.scope], ['$85.00/hr', '$191.87', 'Repair the keel.']);
  assert.deepEqual(read.tasks, [{ name: 'Keel', hours: '1.3', price: '$110.50' }, { name: 'Gel coat', hours: '2.75', price: '$233.75' }]);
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
test('the sum check: an unnamed task\'s price counts like any other, and the message has no unnamed-task sentence', () => {
  const unnamed = data({ grandTotal: 706.12, tasks: [...data().tasks, { name: '' }] });
  assert.equal(ctx._cardSumProblem(unnamed, money({ taskPrices: [110.5, 233.75, 170] })), '');
  const off = ctx._cardSumProblem(unnamed, money({ taskPrices: [110.5, 233.75, 160] }));
  assert.ok(off.includes('Task prices: $504.25') && off.includes('Difference: $10.00') && !off.includes('no name'), off);
  assert.ok(off.startsWith('Nothing was saved or sent to Trello'), off);
});
test('a task with no name is listed as "Repair Task <id>", the name the estimate shows; named tasks are untouched', () => {
  const d = data({ grandTotal: 706.12, tasks: [{ name: '', rows: [{ hours: 1 }] }, { name: 'Gel coat', rows: [{ hours: 2 }] }, { name: '', rows: [{ hours: 0.5 }] }] });
  const text = card(d, money({ taskPrices: [85, 170, 42.5], taskIds: ['4', '5', '7'] }));
  assert.ok(text.includes('\n- Repair Task 4 (1.0 hrs): $85.00\n- Gel coat (2.0 hrs): $170.00\n- Repair Task 7 (0.5 hrs): $42.50\n'), text);
});
test('hours: two decimals, one when the second is 0', () => {
  for (const [h, want] of [[8.75, '8.75'], [9, '9.0'], [1.3, '1.3'], [0.1 + 0.2, '0.3'], [2.004, '2.0'], [0, '0.0'], [12.345, '12.35'], [undefined, '0.0']]) assert.equal(ctx._cardHours(h), want, String(h));
  const text = card(data({ tasks: [{ name: 'A', rows: [{ hours: 8.75 }] }, { name: 'B', rows: [{ hours: 9 }] }, { name: 'C', rows: [{ hours: 1.3 }] }] }), money({ taskPrices: [1, 2, 3] }));
  assert.ok(text.includes('- A (8.75 hrs): $1.00\n- B (9.0 hrs): $2.00\n- C (1.3 hrs): $3.00'), text);
});
test('the reader takes old "(8.8 hrs)" lines, new "(8.75 hrs)" and "(9.0 hrs)" lines, with or without a price', () => {
  const read = (lines) => plain(ctx._cardDescParse('**Total:** $1.00\n\n**Scope of Work:**\nx\n' + lines.join('\n') + '\n\n[View Estimate on ChemCalc](https://chemcalc.co/estimate.html)').tasks);
  assert.deepEqual(read(['- Old (8.8 hrs)', '- New (8.75 hrs): $743.75', '- Whole (9.0 hrs): $765.00']),
    [{ name: 'Old', hours: '8.8', price: '' }, { name: 'New', hours: '8.75', price: '$743.75' }, { name: 'Whole', hours: '9.0', price: '$765.00' }]);
});
test('hours on a card written with one decimal are not a change when the estimate has not moved; a real change shows', () => {
  const was = desc({ tasks: [['Keel', '8.8'], ['Paint', '9.0']] });
  assert.deepEqual(changes(was, desc({ tasks: [['Keel', '8.75'], ['Paint', '9.0']] })), []);
  assert.deepEqual(changes(was, desc({ tasks: [['Keel', '9.25'], ['Paint', '9.0']] })), ['Task hours: Keel 8.8 → 9.25']);
  assert.deepEqual(changes(desc({ tasks: [['Keel', '8.75']] }), desc({ tasks: [['Keel', '8.8']] })), ['Task hours: Keel 8.75 → 8.8']);
});
test('who: the greeting\'s first name, else the business name, else nobody (never the email)', () => {
  assert.equal(ctx._cardWho({ full_name: 'Leo Tester', biz_name: 'Test Marine' }), 'Leo');
  assert.equal(ctx._cardWho({ full_name: '  ', biz_name: 'Test Marine' }), 'Test Marine');
  assert.equal(ctx._cardWho({ email: 'person@example.test' }), '');
  assert.equal(ctx._cardWho({}, { email: 'person@example.test' }), '');
  assert.equal(ctx._cardWho(null, null), '');
});
test('the comment with no name and no business name has no "by" and no email text', () => {
  const text = ctx._cardComment('December 15, 2026', '2:41 PM', ctx._cardWho({}, { email: 'person@example.test' }), 2, 'Ada - EST-1 V2.pdf', ['Ada - EST-1 V1.pdf'], []);
  assert.ok(text.startsWith('Estimate updated December 15, 2026 at 2:41 PM (version 2).\n'), text);
  assert.ok(!/ by |person|example/.test(text), text);
});

// A card's description with the user's own text above and below ChemCalc's lines
const block = (o = {}) => desc(o);
const NOTE_ABOVE = 'Call Ada on Monday.\n\nGate code 1234';
const NOTE_BELOW = '\n\nTodo: order cloth\r\n  indented line\n- keel task I added';
test('the span: from the first "**Estimate:** " line through the first "[View Estimate on ChemCalc](" line after it', () => {
  const old = NOTE_ABOVE + '\n\n' + block() + NOTE_BELOW;
  const span = ctx._cardSpan(old);
  assert.equal(old.slice(span.start, span.end), block());
  assert.equal(ctx._cardSpan(block()).start, 0);
  assert.equal(ctx._cardSpan('**Estimate:** 1\nno link line'), null);
  assert.equal(ctx._cardSpan('[View Estimate on ChemCalc](x)\n**Estimate:** 1'), null);
  assert.equal(ctx._cardSpan(null), null);
});
test('an update replaces only that span: the text above and below stays byte for byte', () => {
  const old = NOTE_ABOVE + '\n\n' + block() + NOTE_BELOW;
  const next = block({ total: '$1,250.00', scope: 'New scope' });
  const merged = ctx._cardMerge(old, next);
  assert.equal(merged, NOTE_ABOVE + '\n\n' + next + NOTE_BELOW);
  assert.ok(merged.startsWith(NOTE_ABOVE + '\n\n') && merged.endsWith(NOTE_BELOW));
  assert.equal(ctx._cardMerge(block(), next), next);
  const crlf = 'top\r\n' + block().replace(/\n/g, '\r\n') + '\r\nbottom';
  assert.equal(ctx._cardMerge(crlf, next), 'top\r\n' + next + '\r\nbottom');
});
test('with ChemCalc\'s lines deleted, or cut short, the new block goes first, a blank line, then the whole old description', () => {
  assert.equal(ctx._cardMerge(NOTE_ABOVE, 'BLOCK'), 'BLOCK\n\n' + NOTE_ABOVE);
  const partial = '**Estimate:** 1\n**Total:** $1.00\nmy note';
  assert.equal(ctx._cardMerge(partial, 'BLOCK'), 'BLOCK\n\n' + partial);
  assert.equal(ctx._cardMerge('', 'BLOCK'), 'BLOCK');
  assert.equal(ctx._cardMerge(null, 'BLOCK'), 'BLOCK');
});
test('the limit the function accepts is 16384 characters', () => assert.equal(ctx._CARD_DESC_MAX, 16384));
test('the changes come from ChemCalc\'s lines only: the user\'s notes never show up', () => {
  const old = 'Call Ada: tel 555-0100 Total: $5\n\n' + block() + '\n\n**Total:** $9.99\n- a task (1.0 hrs)';
  const span = ctx._cardSpan(old);
  assert.deepEqual(changes(old.slice(span.start, span.end), block({ total: '$1,250.00' })), ['Total: $1,000.00 → $1,250.00']);
});
test('the time reads like 2:41 PM, with plain spaces', () => {
  assert.equal(ctx._cardTime(new Date(2026, 11, 14, 14, 41)), '2:41 PM');
  assert.equal(ctx._cardTime(new Date(2026, 11, 14, 9, 5)), '9:05 AM');
});
