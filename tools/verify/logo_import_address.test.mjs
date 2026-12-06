// S2: the pure address pieces of the logo-import function: directAddress (Drive and Dropbox share links), checkAddress (parser spellings, name rules)
// and isPublicAddress (IPv4 refuse list, IPv6 allowlist). node --test tools/verify/logo_import_address.test.mjs
// NOTE: the Drive and Dropbox forms are INFERRED from public documentation; these tests prove only OUR conversion, not what Google or Dropbox do.
import test from 'node:test';
import assert from 'node:assert/strict';

const H = await import(process.env.LOGO_IMPORT_HANDLER ? (await import('node:url')).pathToFileURL(process.env.LOGO_IMPORT_HANDLER).href : new URL('../../supabase/functions/logo-import/handler.ts', import.meta.url).href);   // LOGO_IMPORT_HANDLER=<copy of handler.ts>: the mutation script runs the tests against a mutant
const { directAddress, checkAddress, isPublicAddress, parseIPv6, parseIPv4 } = H;

const code = (fn) => { try { fn(); return null; } catch (e) { return e.code ?? 'other:' + e.message; } };

/* ---------- directAddress ---------- */
const ID = 'ABCDEFGHIJ1234567890_-abc';
const DIRECT = (id, extra = '') => `https://drive.google.com/uc?export=download&id=${id}${extra}`;
const TABLE = [
  // Google Drive
  [`https://drive.google.com/file/d/${ID}/view?usp=sharing`, DIRECT(ID)],
  [`https://drive.google.com/file/d/${ID}/view`, DIRECT(ID)],
  [`https://drive.google.com/file/d/${ID}/edit`, DIRECT(ID)],
  [`https://drive.google.com/file/d/${ID}/preview`, DIRECT(ID)],
  [`https://drive.google.com/file/d/${ID}`, DIRECT(ID)],
  [`https://drive.google.com/file/d/${ID}?usp=drive_link`, DIRECT(ID)],
  [`https://drive.google.com/file/u/0/d/${ID}/view`, DIRECT(ID)],
  [`https://drive.google.com/file/u/12/d/${ID}/view?usp=sharing`, DIRECT(ID)],
  [`https://drive.google.com/open?id=${ID}`, DIRECT(ID)],
  [`https://drive.google.com/uc?id=${ID}`, DIRECT(ID)],
  [`https://drive.google.com/uc?export=view&id=${ID}`, DIRECT(ID)],
  [`https://drive.google.com/uc?id=${ID}&export=download`, DIRECT(ID)],
  [`https://drive.google.com/file/d/${ID}/view?usp=sharing&resourcekey=0-AbC_dEf-123`, DIRECT(ID, '&resourcekey=0-AbC_dEf-123')],
  [`https://drive.google.com/open?id=${ID}&resourcekey=0-Key`, DIRECT(ID, '&resourcekey=0-Key')],
  [`https://drive.google.com/file/d/${ID}/view?resourcekey=bad%26key`, DIRECT(ID)],                 // a resourcekey that does not match is dropped
  [`http://drive.google.com/file/d/${ID}/view`, DIRECT(ID)],                                          // the result is always https
  [`HTTPS://DRIVE.GOOGLE.COM/file/d/${ID}/view`, DIRECT(ID)],                                         // the parser lower-cases the host
  // Dropbox
  ['https://www.dropbox.com/s/abc123/logo.png?dl=0', 'https://www.dropbox.com/s/abc123/logo.png?dl=1'],
  ['https://dropbox.com/s/abc123/logo.png?dl=0', 'https://dropbox.com/s/abc123/logo.png?dl=1'],
  ['https://www.dropbox.com/s/abc123/logo.png', 'https://www.dropbox.com/s/abc123/logo.png?dl=1'],
  ['https://www.dropbox.com/s/abc123/logo.png?raw=1', 'https://www.dropbox.com/s/abc123/logo.png?dl=1'],
  ['https://www.dropbox.com/s/abc123/logo.png?dl=0&raw=1', 'https://www.dropbox.com/s/abc123/logo.png?dl=1'],
  ['https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY&dl=0', 'https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY&dl=1'],
  ['https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY&st=xyz&dl=0', 'https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY&st=xyz&dl=1'],
  ['https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY', 'https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY&dl=1'],
  ['https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY&raw=1&dl=0', 'https://www.dropbox.com/scl/fi/abc123/logo.png?rlkey=RLKEY&dl=1'],
  ['http://www.dropbox.com/s/abc123/logo.png?dl=0', 'https://www.dropbox.com/s/abc123/logo.png?dl=1'],
  // everything else is returned exactly as typed
  ['https://example.org/logo.png', 'https://example.org/logo.png'],
  ['https://example.org/logo.png?dl=0', 'https://example.org/logo.png?dl=0'],
  ['https://onedrive.live.com/?cid=1&id=2', 'https://onedrive.live.com/?cid=1&id=2'],
  ['https://1drv.ms/i/s!abc', 'https://1drv.ms/i/s!abc'],
  ['https://www.icloud.com/iclouddrive/abc', 'https://www.icloud.com/iclouddrive/abc'],
  ['https://app.box.com/s/abc', 'https://app.box.com/s/abc'],
  ['https://photos.app.goo.gl/abc', 'https://photos.app.goo.gl/abc'],
  [`https://docs.google.com/document/d/${ID}/edit`, `https://docs.google.com/document/d/${ID}/edit`],   // Docs are not converted (not images)
  ['not a web address', 'not a web address'],
  ['', ''],
];
test('directAddress: the conversion table (%d inputs)'.replace('%d', TABLE.length), () => {
  assert.ok(TABLE.length >= 14);
  for (const [input, want] of TABLE) assert.equal(directAddress(input), want, input);
});

test('directAddress: folder links are refused with folder_link (all five patterns)', () => {
  for (const u of [
    `https://drive.google.com/drive/folders/${ID}`, `https://drive.google.com/drive/folders/${ID}?usp=sharing`,
    `https://drive.google.com/drive/u/0/folders/${ID}`, `https://drive.google.com/drive/u/3/folders/${ID}`,
    `https://drive.google.com/folderview?id=${ID}`,
    'https://www.dropbox.com/sh/abc123/xyz?dl=0', 'https://dropbox.com/sh/abc123',
    'https://www.dropbox.com/scl/fo/abc123/xyz?rlkey=k&dl=0',
  ]) assert.equal(code(() => directAddress(u)), 'folder_link', u);
});

test('directAddress: a Drive link with an ID that is too short, or with a bad character, is not converted', () => {
  for (const u of ['https://drive.google.com/file/d/SHORT/view', 'https://drive.google.com/open?id=ABCDEFGHI', 'https://drive.google.com/file/d/ABC%2FDEFGHIJKL/view', 'https://drive.google.com/open', 'https://drive.google.com/uc?export=download']) assert.equal(directAddress(u), u, u);
  assert.equal(directAddress('https://drive.google.com/open?id=' + 'A'.repeat(201)), 'https://drive.google.com/open?id=' + 'A'.repeat(201), '201 characters is too long');
  assert.equal(directAddress('https://drive.google.com/open?id=' + 'A'.repeat(200)), DIRECT('A'.repeat(200)), '200 is the limit');
  assert.equal(directAddress('https://drive.google.com/open?id=' + 'A'.repeat(10)), DIRECT('A'.repeat(10)), '10 is the minimum');
});

test('directAddress: a link that merely contains a drive or dropbox name is not converted', () => {
  for (const u of [
    `https://example.org/redirect?to=https://drive.google.com/file/d/${ID}/view`,
    `https://example.org/drive.google.com/file/d/${ID}/view`,
    `https://example.org/s/abc/logo.png?next=dropbox.com`,
    `https://drive.google.com.evil.example/file/d/${ID}/view`,
    `https://notdropbox.com/s/abc/logo.png`, `https://evil-dropbox.com/s/abc/logo.png`, `https://dropbox.com.evil.example/s/abc/logo.png`,
    `https://evildrive.google.com/file/d/${ID}/view`, `https://xdrive.google.com/file/d/${ID}/view`,
    `https://drive.google.com@evil.example/file/d/${ID}/view`,
    `https://evil.example/@drive.google.com/file/d/${ID}/view`,
  ]) assert.equal(directAddress(u), u, u);
});

test('directAddress: the ID is strict: extra text (&, #, @) never rides along into the result', () => {
  assert.equal(directAddress(`https://drive.google.com/uc?id=${ID}&export=view`), DIRECT(ID));
  assert.equal(directAddress(`https://drive.google.com/uc?id=${ID}#x`), DIRECT(ID));
  assert.equal(directAddress(`https://drive.google.com/uc?id=${ID}@evil.example`), `https://drive.google.com/uc?id=${ID}@evil.example`);
  assert.equal(directAddress(`https://drive.google.com/open?id=${ID}%26export=view`), `https://drive.google.com/open?id=${ID}%26export=view`);
  assert.equal(directAddress(`https://drive.google.com/file/d/${ID}@evil.example/view`), `https://drive.google.com/file/d/${ID}@evil.example/view`);
  assert.equal(directAddress(`https://drive.google.com/file/d/${ID}%23x/view`), `https://drive.google.com/file/d/${ID}%23x/view`);
  for (const bad of ['&', '#', '@', '/', '?', ' ', '%']) {
    const out = directAddress(`https://drive.google.com/open?id=ABCDEFGHIJ${encodeURIComponent(bad)}tail`);
    assert.ok(!out.includes('export=download&id=ABCDEFGHIJ'), 'not converted for ' + JSON.stringify(bad));
  }
});

/* ---------- checkAddress ---------- */
test('checkAddress: a normal address passes, the fragment is dropped, a trailing dot is removed', () => {
  assert.deepEqual({ ...checkAddress('https://logos.example.org/a/b.png?x=1#frag') }, { href: 'https://logos.example.org/a/b.png?x=1', hostname: 'logos.example.org' });
  assert.equal(checkAddress('https://logos.example.org./a.png').hostname, 'logos.example.org');
  assert.equal(checkAddress('https://LOGOS.Example.ORG/a.png').hostname, 'logos.example.org');
  assert.equal(checkAddress('https://logos.example.org:443/a.png').href, 'https://logos.example.org/a.png');
  assert.equal(checkAddress('https://xn--bcher-kva.example/a.png').hostname, 'xn--bcher-kva.example');
  assert.equal(checkAddress('https://bücher.example/a.png').hostname, 'xn--bcher-kva.example', 'internationalised names arrive as xn--');
});

test('checkAddress: scheme, credentials, port and length', () => {
  const bad = (u) => code(() => checkAddress(u));
  assert.equal(bad('http://logos.example.org/a.png'), 'bad_address');
  assert.equal(bad('ftp://logos.example.org/a.png'), 'bad_address');
  assert.equal(bad('data:image/png;base64,AAAA'), 'bad_address');
  assert.equal(bad('javascript:alert(1)'), 'bad_address');
  assert.equal(bad('//logos.example.org/a.png'), 'bad_address');
  assert.equal(bad('logos.example.org/a.png'), 'bad_address');
  assert.equal(bad(''), 'bad_address');
  assert.equal(bad('https://user@logos.example.org/a.png'), 'bad_address');
  assert.equal(bad('https://user:pw@logos.example.org/a.png'), 'bad_address');
  assert.equal(bad('https://example.com@127.0.0.1/'), 'bad_address', 'a username in front of an IP is refused for the username');
  assert.equal(bad('https://logos.example.org:8443/a.png'), 'bad_address');
  assert.equal(bad('https://logos.example.org:80/a.png'), 'bad_address');
  assert.equal(bad('https://logos.example.org:444/a.png'), 'bad_address');
  const ok2000 = 'https://logos.example.org/' + 'a'.repeat(2000 - 'https://logos.example.org/'.length);
  assert.equal(ok2000.length, 2000);
  assert.equal(bad(ok2000), null, '2000 characters pass');
  assert.equal(bad(ok2000 + 'a'), 'bad_address', '2001 characters are refused');
});

test('checkAddress: every numeric and bracketed spelling of an IP is refused as blocked, before any fetch', () => {
  const spellings = [
    'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f000001/', 'https://0177.0.0.1/', 'https://127.1/', 'https://0/', 'https://0.0.0.0/',
    'https://10.0.0.1/', 'https://169.254.169.254/latest/meta-data/', 'https://8.8.8.8/', 'https://93.184.216.34/',
    'https://[::1]/', 'https://[::]/', 'https://[::ffff:127.0.0.1]/', 'https://[::ffff:7f00:1]/', 'https://[::127.0.0.1]/', 'https://[::7f00:1]/',
    'https://[64:ff9b::7f00:1]/', 'https://[2002:7f00:1::]/', 'https://[2606:4700:4700::1111]/', 'https://[fe80::1]/', 'https://[fc00::1]/',
  ];
  for (const s of spellings) assert.equal(code(() => checkAddress(s)), 'blocked', s);
});

test('checkAddress: the URL parser really does rewrite those spellings (so the rule above judges the parsed host)', () => {
  assert.equal(new URL('https://2130706433/').hostname, '127.0.0.1');
  assert.equal(new URL('https://0x7f000001/').hostname, '127.0.0.1');
  assert.equal(new URL('https://0177.0.0.1/').hostname, '127.0.0.1');
  assert.equal(new URL('https://127.1/').hostname, '127.0.0.1');
  assert.equal(new URL('https://0/').hostname, '0.0.0.0');
  assert.equal(new URL('https://[::ffff:127.0.0.1]/').hostname, '[::ffff:7f00:1]');
  assert.equal(new URL('https://[::127.0.0.1]/').hostname, '[::7f00:1]');
  assert.equal(new URL('https://[64:ff9b::7f00:1]/').hostname, '[64:ff9b::7f00:1]');
  assert.equal(new URL('https://[2002:7f00:1::]/').hostname, '[2002:7f00:1::]');
  assert.equal(new URL('https://LOCALHOST./').hostname, 'localhost.');
});

test('checkAddress: name rules: localhost (with a dot or capitals), single-label names and the reserved suffixes are blocked', () => {
  for (const s of [
    'https://localhost/', 'https://LOCALHOST./', 'https://localhost./a', 'https://intranet/', 'https://printer/a.png', 'https://a.localhost/', 'https://x.y.localhost./',
    'https://nas.local/', 'https://db.internal/', 'https://router.lan/', 'https://x.home.arpa/', 'https://host.localdomain/', 'https://site.test/', 'https://bad.invalid/',
    'https://a.b.local./',
  ]) assert.equal(code(() => checkAddress(s)), 'blocked', s);
  // lookalikes that are NOT those suffixes pass the name check
  for (const s of ['https://notlocal.com/', 'https://mylocal.example/', 'https://localhost.example.com/', 'https://test.example.com/', 'https://internal.example.com/', 'https://a.lan.example/']) assert.equal(code(() => checkAddress(s)), null, s);
  assert.equal(code(() => checkAddress('https://exa_mple.org/')), 'blocked', 'an underscore is not a letter, digit, hyphen or dot');
  assert.equal(code(() => checkAddress('https://a..b.example/')), 'blocked', 'an empty label');
});

/* ---------- the address tables ---------- */
const PUBLIC4 = ['8.8.8.8', '1.1.1.1', '142.250.80.46', '93.184.216.34', '104.16.0.1', '151.101.1.1', '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '126.255.255.255', '128.0.0.0',
  '169.253.255.255', '169.255.0.0', '172.15.255.255', '172.32.0.0', '192.0.1.0', '192.0.3.0', '192.88.98.255', '192.88.100.0', '192.167.255.255', '192.169.0.0', '198.17.255.255', '198.20.0.0',
  '198.51.99.255', '198.51.101.0', '203.0.112.255', '203.0.114.0', '223.255.255.255'];
const REFUSED4 = ['0.0.0.0', '0.255.255.255', '10.0.0.0', '10.255.255.255', '100.64.0.0', '100.127.255.255', '127.0.0.0', '127.0.0.1', '127.255.255.255', '169.254.0.0', '169.254.169.254', '169.254.255.255',
  '172.16.0.0', '172.31.255.255', '192.0.0.0', '192.0.0.255', '192.0.2.0', '192.0.2.255', '192.88.99.0', '192.88.99.255', '192.168.0.0', '192.168.255.255', '198.18.0.0', '198.19.255.255',
  '198.51.100.0', '198.51.100.255', '203.0.113.0', '203.0.113.255', '224.0.0.0', '239.255.255.255', '240.0.0.0', '255.255.255.254', '255.255.255.255'];
const PUBLIC6 = ['2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4001:81b::200e', '2000::', '2000::1', '3ffe::1', '2001:200::', '2001:200::1', '2001:db7:ffff:ffff:ffff:ffff:ffff:ffff', '2001:db9::', '2003::', '3fff:1000::', '3ffe:ffff::', '3fff:1000:0:0:0:0:0:1', '2001:4860::1',
  '2400:cb00::1', '2603:1000::1', '2620:fe::fe', '2a03:2880:f12f:83:face:b00c:0:25de'];
const REFUSED6 = ['::', '::1', '::ffff:0:0', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', '::127.0.0.1', '64:ff9b::1', '64:ff9b::7f00:1', 'fc00::', 'fd12:3456::1', 'fdff:ffff::', 'fe80::1', 'febf:ffff::', 'fec0::1',
  'ff00::', 'ff02::1', '1fff:ffff::', '4000::', 'e000::1', '2001::', '2001::1', '2001:1ff:ffff::', '2001:db8::', '2001:db8:ffff::1', '2002::', '2002:7f00:1::', '2002:ffff::', '3fff::', '3fff:fff:ffff::1', 'fe80::1%eth0', '2001:200', 'garbage', '1:2:3:4:5:6:7:8:9', '::1::2', '2606:4700::zzzz', '12345::1'];

test('IPv4 refuse list: every range at both ends and just outside it, plus ordinary public addresses (%d)'.replace('%d', String(PUBLIC4.length + REFUSED4.length)), () => {
  for (const ip of REFUSED4) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of PUBLIC4) assert.equal(isPublicAddress(ip), true, ip);
});

test('IPv6 allowlist: inside 2000::/3 and outside the special blocks passes; everything else is refused (%d)'.replace('%d', String(PUBLIC6.length + REFUSED6.length)), () => {
  for (const ip of REFUSED6) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of PUBLIC6) assert.equal(isPublicAddress(ip), true, ip);
});

test('the tables together hold at least 60 addresses, with the three named public ones', () => {
  assert.ok(PUBLIC4.length + REFUSED4.length + PUBLIC6.length + REFUSED6.length >= 60);
  for (const ip of ['8.8.8.8', '142.250.80.46', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true);
});

test('parseIPv6 and parseIPv4: the numeric parsing itself', () => {
  assert.deepEqual([...parseIPv6('::1')], [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual([...parseIPv6('2001:db8::ff00:42:8329')], [0x2001, 0xdb8, 0, 0, 0, 0xff00, 0x42, 0x8329]);
  assert.deepEqual([...parseIPv6('::ffff:1.2.3.4')], [0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
  assert.deepEqual([...parseIPv6('1:2:3:4:5:6:7:8')], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...parseIPv6('1:2:3:4:5:6:1.2.3.4')], [1, 2, 3, 4, 5, 6, 0x0102, 0x0304]);
  assert.deepEqual([...parseIPv6('1:2:3:4:5:6:7::')], [1, 2, 3, 4, 5, 6, 7, 0]);
  for (const bad of ['', ':', ':::', '1::2::3', 'fe80::1%1', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', 'g::1', '::1.2.3', '::1.2.3.256', '1.2.3.4']) assert.equal(parseIPv6(bad), null, bad);
  assert.equal(parseIPv4('8.8.8.8'), 134744072);
  assert.equal(parseIPv4('255.255.255.255'), 4294967295);
  for (const bad of ['1.2.3', '1.2.3.4.5', '256.1.1.1', '1.2.3.-4', '01.2.3.a', '']) assert.equal(parseIPv4(bad), null, bad);
});
