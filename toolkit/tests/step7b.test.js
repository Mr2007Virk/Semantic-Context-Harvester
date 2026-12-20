const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeHTML, matchesSearchQuery, countWords, migrateSettings } = require('../../extension/lib.js');

test('escapeHTML escapes single quotes alongside &, <, >, and "', () => {
  assert.equal(escapeHTML("O'Reilly & <Tag> \"q\""), "O&#39;Reilly &amp; &lt;Tag&gt; &quot;q&quot;");
});

test('matchesSearchQuery matches URL path/query/fragment in addition to title and hostname', () => {
  const it = { title: 'Overview', url: 'https://docs.example.com/guides/consensus-raft?v=2#quorum' };
  assert.equal(matchesSearchQuery(it, 'consensus-raft'), true);
  assert.equal(matchesSearchQuery(it, '#quorum'), true);
  assert.equal(matchesSearchQuery(it, 'nonexistent'), false);
});

test('countWords returns 0 for empty or whitespace-only page text', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   \n\t  '), 0);
  assert.equal(countWords('alpha beta'), 2);
});

test('migrateSettings tolerantly strips dead director_endpoint and vector_endpoint keys', () => {
  const res1 = migrateSettings({ schema_version: 2, domain_preferences: {}, page_overrides: {}, director_endpoint: '/api/director', vector_endpoint: '/api/vector-search' });
  assert.equal(res1.changed, true);
  assert.equal('director_endpoint' in res1.settings, false);
  assert.equal('vector_endpoint' in res1.settings, false);
  assert.equal(migrateSettings(res1.settings).changed, false);
});
