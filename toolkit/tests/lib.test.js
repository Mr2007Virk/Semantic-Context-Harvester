const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../../extension/lib.js');

test('(a) lib.js loads in Node with no DOM or chrome globals', () => {
  assert.equal(typeof globalThis.window, 'undefined');
  assert.equal(typeof globalThis.document, 'undefined');
  assert.equal(typeof globalThis.chrome, 'undefined');
  const expectedExports = [
    'getHostname',
    'normalizeUrl',
    'normalizeTitle',
    'windowSignature',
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
  assert.ok(out.endsWith('\n') && !out.endsWith('\n\n'), 'Output must end with a single newline');
  assert.equal(out.split('\n\n').length, 3, 'Blocks must be separated by one blank line');

  // mirrors popup.js handleStudioUpload; replaced by a lib parser in Step 5
  const numberedRegex = /(\d+)\.\s*TITLE:\s*([^\r\n]+)\r?\n\s*URL:\s*(\S+)/gi;
  const roundTripped = [];
  let match;
  while ((match = numberedRegex.exec(out)) !== null) {
    roundTripped.push({ title: match[2].trim(), url: match[3].trim() });
  }
  assert.deepEqual(
    roundTripped,
    entries.map((e) => ({ title: e.title, url: e.url }))
  );
});

test('(c) formatTxt([]) returns empty string without throwing', () => {
  let out;
  assert.doesNotThrow(() => {
    out = lib.formatTxt([]);
  });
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
  assert.doesNotThrow(() => {
    out = lib.formatMd([], '2026-12-18');
  });
  assert.equal(typeof out, 'string');
});
