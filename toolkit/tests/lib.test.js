const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../../extension/lib.js');

test('(a) lib.js loads in Node with no DOM or chrome globals and windowSignature removed', () => {
  assert.equal(typeof globalThis.window, 'undefined');
  assert.equal(typeof globalThis.document, 'undefined');
  assert.equal(typeof globalThis.chrome, 'undefined');
  assert.equal(typeof lib.windowSignature, 'undefined');
  const expectedExports = [
    'getHostname',
    'normalizeUrl',
    'legacyNormalizeUrl',
    'normalizeTitle',
    'migrateSettings',
    'formatICSDate',
    'buildICS',
    'escapeHTML',
    'formatTxt',
    'formatMd'
  ];
  for (const name of expectedExports) {
    assert.equal(typeof lib[name], 'function', 'Missing export: ' + name);
  }
});

test('(b) formatTxt for 3 entries round-trips through handleStudioUpload numbered regex', () => {
  const entries = [
    { title: 'Alpha Study Guide', url: 'https://example.com/alpha', file: 'one.txt' },
    { title: 'Beta Reference Doc', url: 'https://docs.example.org/beta?x=1', file: 'one.txt' },
    { title: 'Gamma Field Notes', url: 'https://research.net/gamma#top', file: 'two.txt' }
  ];
  const out = lib.formatTxt(entries);
  assert.ok(out.endsWith('\n') && !out.endsWith('\n\n'));
  assert.equal(out.split('\n\n').length, 3);

  // mirrors popup.js handleStudioUpload; replaced by a lib parser in Step 5
  const numberedRegex = /(\d+)\.\s*TITLE:\s*([^\r\n]+)\r?\n\s*URL:\s*(\S+)/gi;
  const roundTripped = [];
  let match;
  while ((match = numberedRegex.exec(out)) !== null) {
    roundTripped.push({ title: match[2].trim(), url: match[3].trim() });
  }
  assert.deepEqual(roundTripped, entries.map((e) => ({ title: e.title, url: e.url })));
});

test('(c) formatTxt([]) returns empty string without throwing', () => {
  let out;
  assert.doesNotThrow(() => { out = lib.formatTxt([]); });
  assert.equal(out, '');
});

test('(d) formatMd groups by hostname and includes each title/url line using a fixed date', () => {
  const entries = [
    { title: 'First Article', url: 'https://www.example.com/first', file: 'a.txt' },
    { title: 'Second Article', url: 'https://docs.other.org/second', file: 'a.txt' },
    { title: 'Third Article', url: 'https://example.com/third', file: 'b.txt' }
  ];
  const md = lib.formatMd(entries, '2026-12-18');
  assert.ok(md.startsWith('# Saved Research Collection (2026-12-18)\n\n'));
  assert.ok(
    md.includes(
      '## example.com (2 pages)\n' +
      '- **[First Article](https://www.example.com/first)**\n' +
      '- **[Third Article](https://example.com/third)**\n'
    )
  );
  assert.ok(
    md.includes(
      '## docs.other.org (1 pages)\n' +
      '- **[Second Article](https://docs.other.org/second)**\n'
    )
  );
});

test('(e) formatMd([]) does not throw', () => {
  let out;
  assert.doesNotThrow(() => { out = lib.formatMd([], '2026-12-18'); });
  assert.equal(typeof out, 'string');
});

test('(f) normalizeUrl table: path case, #fragment, trailing slash, root, query, scheme/host, default port, falsy, unparseable', () => {
  // Path case kept (/Page vs /page differ)
  assert.equal(lib.normalizeUrl('https://example.com/Page'), 'https://example.com/Page');
  assert.equal(lib.normalizeUrl('https://example.com/page'), 'https://example.com/page');
  assert.notEqual(lib.normalizeUrl('https://example.com/Page'), lib.normalizeUrl('https://example.com/page'));

  // #fragment kept (#a vs #b differ)
  assert.equal(lib.normalizeUrl('https://example.com/spa#a'), 'https://example.com/spa#a');
  assert.equal(lib.normalizeUrl('https://example.com/spa#b'), 'https://example.com/spa#b');
  assert.notEqual(lib.normalizeUrl('https://example.com/spa#a'), lib.normalizeUrl('https://example.com/spa#b'));

  // Trailing slash removed on "/docs/" (one slash), while root "http://h/" equals "http://h"
  assert.equal(lib.normalizeUrl('http://h/docs/'), 'http://h/docs');
  assert.equal(lib.normalizeUrl('http://h/'), 'http://h');
  assert.equal(lib.normalizeUrl('http://h'), 'http://h');
  assert.equal(lib.normalizeUrl('http://h/'), lib.normalizeUrl('http://h'));

  // Query kept verbatim & "/a/?x=1" becomes "/a?x=1"
  assert.equal(lib.normalizeUrl('https://example.com/a/?x=1'), 'https://example.com/a?x=1');
  assert.equal(lib.normalizeUrl('https://example.com/a/?z=2&a=1#sec'), 'https://example.com/a?z=2&a=1#sec');

  // Percent-encoding preserved verbatim
  assert.equal(lib.normalizeUrl('https://example.com/%7Euser/a%20b'), 'https://example.com/%7Euser/a%20b');

  // Scheme and host lowercased; default port dropped
  assert.equal(lib.normalizeUrl('HTTP://Sub.Example.COM:80/MixedCase'), 'http://sub.example.com/MixedCase');
  assert.equal(lib.normalizeUrl('HTTPS://Example.COM:443/x'), 'https://example.com/x');
  assert.equal(lib.normalizeUrl('http://h:80/x'), lib.normalizeUrl('http://h/x'));
  assert.equal(lib.normalizeUrl('http://h:8080/x'), 'http://h:8080/x');

  // Falsy returns ""
  assert.equal(lib.normalizeUrl(''), '');
  assert.equal(lib.normalizeUrl('   '), '');
  assert.equal(lib.normalizeUrl(null), '');
  assert.equal(lib.normalizeUrl(undefined), '');
  assert.equal(lib.normalizeUrl(false), '');

  // Unparseable input returned trimmed unchanged and never throws
  let unparsed;
  assert.doesNotThrow(() => {
    unparsed = lib.normalizeUrl('  not a url  ');
  });
  assert.equal(unparsed, 'not a url');
  assert.equal(lib.normalizeUrl('  Not A URL  '), 'Not A URL');
});

test('(g) legacyNormalizeUrl characterization: lowercases path, drops #, strips trailing slash', () => {
  assert.equal(lib.legacyNormalizeUrl('HTTP://Example.COM/Docs/Page'), 'http://example.com/docs/page');
  assert.equal(lib.legacyNormalizeUrl('http://example.com/spa#overview'), 'http://example.com/spa');
  assert.equal(lib.legacyNormalizeUrl('http://example.com/docs/'), 'http://example.com/docs');
});
