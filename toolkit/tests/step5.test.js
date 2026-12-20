const test = require('node:test');
const assert = require('node:assert/strict');
const { formatMd, parseSavedContent, mdEscapeTitle, mdEncodeUrl } = require('../../extension/lib.js');

test('Markdown round-trip preserves hyphens, brackets, backslashes, and URLs with parentheses', () => {
  const items = [
    { title: 'RFC-9110 [HTTP Semantics] - Part 1', url: 'https://en.wikipedia.org/wiki/Rust_(programming_language)', overview: 'Ignore https://bogus.example/overview_(1)', keyNote: 'Also ignore [note](https://bogus.example/note)' },
    { title: 'Edge \\ Slash & [Nested [Brackets]]', url: 'https://example.com/a)b(c?x=%29#frag' }
  ];
  const md = formatMd(items, '2026-12-19');
  assert.ok(md.includes('%28programming_language%29'));
  assert.deepEqual(parseSavedContent(md), items.map(({ title, url }) => ({ title, url })));
});

test('parseSavedContent accepts legacy unescaped Markdown and skips > blockquotes', () => {
  const legacy = ['# Saved Research Collection (2026-12-01)', '## en.wikipedia.org (1 pages)', '- **[Legacy - [Title] Here](https://en.wikipedia.org/wiki/Function_(mathematics))**', '  > *Overview:* Blockquote https://ignore.example/1', '> Quote https://ignore.example/2'].join('\n');
  assert.deepEqual(parseSavedContent(legacy), [{ title: 'Legacy - [Title] Here', url: 'https://en.wikipedia.org/wiki/Function_(mathematics)' }]);
  assert.equal(typeof mdEscapeTitle, 'function'); assert.equal(typeof mdEncodeUrl, 'function');
});
