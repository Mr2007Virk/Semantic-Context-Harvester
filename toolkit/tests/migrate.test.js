const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateSettings } = require('../../extension/lib.js');

test('migrateSettings converts old page_overrides keys, sets schema_version=2, and does not mutate input', () => {
  const input = {
    domain_preferences: { 'example.com': 'allow' },
    page_overrides: {
      'HTTP://Example.COM:80/Docs/?x=1': { status: 'skip' },
      'http://h/': { status: 'include' }
    }
  };
  const snapshot = JSON.parse(JSON.stringify(input));
  const res = migrateSettings(input);

  assert.deepEqual(input, snapshot, 'Input object must not be mutated');
  assert.equal(res.changed, true);
  assert.equal(res.settings.schema_version, 2);
  assert.equal(res.collisions.length, 0);
  assert.deepEqual(res.settings.page_overrides, {
    'http://example.com/Docs?x=1': { status: 'skip' },
    'http://h': { status: 'include' }
  });
});

test('migrateSettings is idempotent on second run (changed=false)', () => {
  const first = migrateSettings({
    domain_preferences: { 'docs.org': 'prefer' },
    page_overrides: { 'https://docs.org/guide/': { status: 'skip' } }
  });
  assert.equal(first.changed, true);

  const second = migrateSettings(first.settings);
  assert.equal(second.changed, false);
  assert.deepEqual(second.collisions, []);
  assert.deepEqual(second.settings, first.settings);
});

test('migrateSettings resolves key collisions by preferring skip regardless of key order', () => {
  const resA = migrateSettings({
    page_overrides: {
      'https://example.com/docs/': { status: 'skip' },
      'https://example.com/docs': { status: 'keep' }
    }
  });
  assert.equal(resA.settings.page_overrides['https://example.com/docs'].status, 'skip');
  assert.equal(resA.collisions.length, 1);

  const resB = migrateSettings({
    page_overrides: {
      'https://example.com/docs/': { status: 'keep' },
      'https://example.com/docs': { status: 'skip' }
    }
  });
  assert.equal(resB.settings.page_overrides['https://example.com/docs'].status, 'skip');
  assert.equal(resB.collisions.length, 1);
});

test('migrateSettings leaves domain_preferences untouched and preserves unknown fields', () => {
  const res = migrateSettings({
    domain_preferences: { 'sub.example.com': 'skip', 'arxiv.org': 'keep' },
    page_overrides: {},
    custom_theme: 'midnight',
    nested_meta: { cohort: 7 }
  });
  assert.deepEqual(res.settings.domain_preferences, { 'sub.example.com': 'skip', 'arxiv.org': 'keep' });
  assert.equal(res.settings.custom_theme, 'midnight');
  assert.deepEqual(res.settings.nested_meta, { cohort: 7 });
  assert.equal(res.settings.schema_version, 2);
});

test('migrateSettings handles undefined, null, and empty object inputs cleanly', () => {
  for (const emptyInput of [undefined, null, {}]) {
    const res = migrateSettings(emptyInput);
    assert.equal(res.changed, true);
    assert.equal(res.settings.schema_version, 2);
    assert.deepEqual(res.settings.domain_preferences, {});
    assert.deepEqual(res.settings.page_overrides, {});
    assert.deepEqual(res.collisions, []);
  }
});
