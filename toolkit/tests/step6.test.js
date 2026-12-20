const test = require('node:test');
const assert = require('node:assert/strict');
const { collectNeededOrigins, toOriginPattern, createRequestGuard } = require('../../extension/lib.js');

test('collectNeededOrigins dedupes http(s) origins, skips active tabs, held origins, and non-http schemes', () => {
  const items = [
    { url: 'https://example.com/a', active: true },
    { url: 'https://sub.example.com:8443/p1', active: false },
    { url: 'https://sub.example.com:8443/p2', active: false },
    { url: 'http://held.org/doc', active: false },
    { url: 'chrome://extensions', active: false },
    { url: 'http://fresh.local:3000/test', active: false }
  ];
  assert.deepEqual(collectNeededOrigins(items, ['http://held.org/*']), ['https://sub.example.com/*', 'http://fresh.local/*']);
  assert.equal(toOriginPattern('about:blank'), '');
});

test('stubbed chrome.permissions flow: already-held, granted batch request, and denied request', async () => {
  const calls = [];
  const makePermStub = (heldSet, grantResult) => ({
    contains: async ({ origins }) => origins.every(o => heldSet.has(o)),
    request: async ({ origins }) => { calls.push(origins); return grantResult; }
  });
  const candidates = [{ url: 'https://a.org/1', active: false }, { url: 'https://b.org/2', active: false }];
  assert.deepEqual(collectNeededOrigins(candidates, new Set(['https://a.org/*', 'https://b.org/*'])), []);
  const permGrant = makePermStub(new Set(), true);
  const batch = collectNeededOrigins(candidates, []);
  assert.equal(await permGrant.request({ origins: batch }), true);
  assert.deepEqual(calls, [['https://a.org/*', 'https://b.org/*']]);
  const permDeny = makePermStub(new Set(), false);
  assert.equal(await permDeny.request({ origins: batch }), false);
});

test('createRequestGuard drops late stale tokens and accepts only current matching token', () => {
  const g = createRequestGuard();
  const t1 = g.next('COLLECTION:TABS:tab-1');
  const t2 = g.next('COLLECTION:TABS:tab-2');
  assert.equal(g.isCurrent(t1, 'COLLECTION:TABS:tab-1'), false);
  assert.equal(g.isCurrent(t2, 'COLLECTION:TABS:tab-2'), true);
  g.invalidate();
  assert.equal(g.isCurrent(t2, 'COLLECTION:TABS:tab-2'), false);
});
