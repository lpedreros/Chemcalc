// The privacy and terms pages: the approved wording is present exactly once; apart from it each policy's own content
// equals the base commit's, and the terms effective date is byte for byte the base's.
//   node --test tools/verify/legal_pages_logo.test.mjs
// A policy's own content is its effective date line and its article. The head, menu and footer of a page are not compared.
// The base is the PARENT of the commit that introduced the wording (found with git log -S); before that commit exists it is HEAD.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const lf = (s) => s.split('\r\n').join('\n');
const page = (f) => lf(readFileSync(ROOT + 'testing/' + f, 'utf8'));
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
function base(file, marker) {
  const introduced = git('log', '--format=%H', '-S' + marker, '--', 'testing/' + file).trim().split('\n').filter(Boolean).pop();
  const rev = introduced ? introduced + '^' : 'HEAD';
  return lf(git('show', rev + ':testing/' + file));
}
function article(s) {
  const found = s.match(/<article\b[\s\S]*?<\/article>/g) || [];
  assert.equal(found.length, 1, 'the page has one policy article');
  return found[0];
}

const LI_INFO = '<li><strong>Business Info (Pro, optional):</strong> the business name, tagline, phone, email, website, address, estimate prefix, logo address and custom terms you enter are stored in your account so they can appear on your estimates.</li>';
const LI_LOGO = '<li><strong>Business Logo (Pro, optional):</strong> If you add a Logo URL in Business Info, ChemCalc downloads the image from the address you give and keeps a copy in its own storage so it can print on your estimates and PDFs. The copy can be viewed by anyone who has its exact web address, the same as a logo on a public website. Clearing the Logo URL deletes the copy, and saving a new Logo URL that copies successfully replaces it; turning off sharing at Google Drive or Dropbox does not delete it. We keep a short log of these downloads for 90 days to apply a daily limit: when it was made, for which account and whether it worked. The log never contains the address or the image.</li>';
const LI_REPAIR = '<li><strong>Repair Estimator (Pro):</strong> estimates you build and save, including your own customers\' names and phone numbers and email addresses; their boat\'s name, make, model, number, year, and hull identification number (HIN); the client list the estimator keeps from these estimates (each client\'s company, name, phone, email and boats, including boat number and year), which you can edit or delete in My Account on the Repair Estimator page; financial details; any notes you add; and, if you\'ve connected Trello, that estimate\'s Trello sync status. This is your business\'s own record about your customers, which we store so you can retrieve and share it \u2014 it isn\'t data we collect about site visitors.</li>';
const REPAIR_CLAUSE_NEW = 'their boat\'s name, make, model, number, year, and hull identification number (HIN); the client list the estimator keeps from these estimates (each client\'s company, name, phone, email and boats, including boat number and year), which you can edit or delete in My Account on the Repair Estimator page; financial details;';
const REPAIR_CLAUSE_OLD = 'their boat\'s name, make, model, and hull identification number (HIN); financial details;';
const LI_FORMS = '<li><strong>Contact Form and Lettering Requests:</strong> when you send our contact form or a design from the Lettering Creator, what you enter is sent to us through Formspree, our form provider. The contact form can include your name, email, phone number, business name, boat details, hull identification number (HIN), boat location, availability and message. A lettering request includes your name, email, phone number, ZIP code, message and design, with a link that reopens the design. Formspree also keeps a copy of what you send. The Lettering Creator saves your design in your own browser so it is there when you come back; your name, email, phone number, ZIP code and message are not saved there.</li>';
const SHARED_NEW = 'Supabase, which hosts our database, file storage and sign-in, Hostinger, which hosts this website, and Formspree, which delivers contact and lettering requests to us), each of whom';
const SHARED_OLD = 'Supabase, which hosts our database, file storage and sign-in, and Hostinger, which hosts this website), each of whom';
const EFFECTIVE_NOW = 'December 26, 2026';
const FAVORITES_NEW = '<li><strong>Saved Favorites:</strong> if you have Pro, starred kits and materials are saved to your account, or kept only in your own browser when the list loads from its backup copy. Without Pro, favorites are not saved.</li>';
const FAVORITES_OLD = '<li><strong>Saved Favorites:</strong> if you\'re logged in, starred kits and materials are saved to your account. If you\'re not logged in, favorites are stored only in your own browser and are never sent to us.</li>';
const SECTION = [
  '      <section class="mp-prose-section">',
  '        <h2>Logos and Business Content (Pro)</h2>',
  '        <p>If you add a logo or other business content to your ChemCalc account, you confirm that you own it or have permission to use it on your estimates and PDFs, and that it does not infringe anyone else\'s rights. ChemCalc keeps a copy of your logo image so it can display it, as described in the <a href="/privacy.html">Privacy Policy</a>.</p>',
  '      </section>',
];
const count = (s, needle) => s.split(needle).length - 1;
const effective = (s) => s.split('\n').filter((l) => l.includes('Effective date'));
const hrefs = (s) => [...article(s).replace(/<!--[\s\S]*?-->/g, '').matchAll(/href="([^"]*)"/g)].map((m) => m[1]).sort();

test('privacy.html: the two list items exist exactly once, after the Estimate PDF item; the Supabase line says file storage', () => {
  const p = page('privacy.html');
  assert.equal(count(p, LI_INFO), 1); assert.equal(count(p, LI_LOGO), 1);
  const lines = p.split('\n'); const idx = (needle) => lines.findIndex((l) => l.includes(needle));
  const pdf = idx('<strong>Estimate PDF for Trello (Pro, optional):</strong>');
  assert.equal(lines[pdf + 1].trim(), LI_INFO); assert.equal(lines[pdf + 2].trim(), LI_LOGO);
  assert.equal(count(p, 'Supabase, which hosts our database, file storage and sign-in'), 1);
  assert.equal(count(p, 'Supabase, which hosts our database and sign-in'), 0);
  assert.ok(lines[pdf + 1].startsWith('          <li>') && lines[pdf + 2].startsWith('          <li>'), 'same indentation as its neighbours');
});
test('privacy.html: the contact and lettering item follows the Emailed Calculator Results item, and Formspree is among the providers', () => {
  const p = article(page('privacy.html'));
  assert.equal(count(p, LI_FORMS), 1); assert.equal(count(p, 'Contact Form and Lettering Requests:'), 1);
  const lines = p.split('\n'); const emailed = lines.findIndex((l) => l.includes('<strong>Emailed Calculator Results:</strong>'));
  assert.equal(lines[emailed + 1], '          ' + LI_FORMS);
  assert.equal(count(p, SHARED_NEW), 1); assert.equal(count(p, SHARED_OLD), 0);
});
test('privacy.html: the Repair Estimator item is the approved text exactly once and the old boat clause is gone', () => {
  const p = page('privacy.html');
  assert.equal(count(p, LI_REPAIR), 1);
  assert.equal(count(p, REPAIR_CLAUSE_OLD), 0);
  assert.equal(count(p, 'Repair Estimator (Pro):'), 1);
});
test('terms.html: the new section exists exactly once, right before Limitation of Liability', () => {
  const t = page('terms.html'); const block = SECTION.join('\n') + '\n';
  assert.equal(count(t, block), 1); assert.equal(count(t, 'Logos and Business Content (Pro)'), 1);
  assert.ok(t.includes(block + '      <section class="mp-prose-section">\n        <h2>Limitation of Liability</h2>'));
});
test('the effective dates: the privacy policy shows the new one, the terms one is byte-identical to the base', () => {
  assert.deepEqual(effective(page('privacy.html')), ['  <p class="mp-hero-tagline">Effective date: ' + EFFECTIVE_NOW + '</p>']);
  const now = effective(page('terms.html')), was = effective(base('terms.html', 'Logos and Business Content (Pro)'));
  assert.equal(now.length, 1); assert.deepEqual(now, was);
  assert.ok(now[0].includes('<p class="mp-hero-tagline">Effective date:'));
});
// HTML comments, trailing spaces and blank lines are not part of the wording.
const plain = (s) => s.replace(/<!--[\s\S]*?-->/g, '').split('\n').map((l) => l.trimEnd()).filter((l) => l !== '');

test('the privacy article differs from the base only by the three list items, the two provider phrases, the Repair Estimator boat and client list clause and the Saved Favorites item', () => {
  const was = article(base('privacy.html', 'Business Logo (Pro, optional)'));
  const now = article(page('privacy.html')).split('\n').filter((l) => ![LI_INFO, LI_LOGO, LI_FORMS].includes(l.trim())).join('\n')
    .split(SHARED_NEW).join(SHARED_OLD)
    .split('Supabase, which hosts our database, file storage and sign-in').join('Supabase, which hosts our database and sign-in')
    .split(REPAIR_CLAUSE_NEW).join(REPAIR_CLAUSE_OLD)
    .split(FAVORITES_NEW).join(FAVORITES_OLD);
  assert.equal(count(page('privacy.html'), FAVORITES_NEW), 1);
  assert.deepEqual(plain(now), plain(was));
});
test('the terms article differs from the base only by the one new section', () => {
  const was = article(base('terms.html', 'Logos and Business Content (Pro)'));
  const now = article(page('terms.html')).split(SECTION.join('\n') + '\n').join('');
  assert.deepEqual(plain(now), plain(was));
});
test('both articles keep all their links (terms gains the one link to the privacy page)', () => {
  const p0 = hrefs(base('privacy.html', 'Business Logo (Pro, optional)')), p1 = hrefs(page('privacy.html'));
  assert.deepEqual(p1, p0); assert.ok(p1.length >= 1);
  const t0 = hrefs(base('terms.html', 'Logos and Business Content (Pro)')), t1 = hrefs(page('terms.html'));
  assert.deepEqual(t1, [...t0, '/privacy.html'].sort()); assert.ok(t1.some((h) => /privacy\.html/.test(h)));
});
