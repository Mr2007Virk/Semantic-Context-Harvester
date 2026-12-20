const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { pruneRestoredSelection, buildICS, makeDeterministicUid, createRequestGuard } = require('../../extension/lib.js');

test('A1: pruneRestoredSelection restores existing ids, drops vanished, rejects stale/mismatch/garbage, caps at 2000', () => {
  const items = [{ id: 'tab-1' }, { id: 'tab-2' }];
  assert.deepEqual(pruneRestoredSelection(['tab-1', 'tab-9', 'tab-2'], items, 'TABS', 'TABS', 1000, 5000, 120000), ['tab-1', 'tab-2']);
  assert.deepEqual(pruneRestoredSelection(['tab-1'], items, 'TABS', 'TABS', 1000, 125000, 120000), []);
  assert.deepEqual(pruneRestoredSelection(['tab-1'], items, 'BOOKMARKS', 'TABS', 1000, 5000, 120000), []);
  assert.deepEqual(pruneRestoredSelection(null, items, 'TABS', 'TABS', 'bad', 5000, 120000), []);
  const bigIds = Array.from({ length: 2100 }, (_, i) => 't-' + i);
  const bigItems = bigIds.map(id => ({ id }));
  assert.equal(pruneRestoredSelection(bigIds, bigItems, 'TABS', 'TABS', 1000, 2000, 120000).length, 2000);
});

test('A2: requestOriginsSync calls session.set before permissions.request synchronously in same tick', async () => {
  const order = [];
  const sandbox = {
    console: { warn: () => {}, log: () => {}, error: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { addEventListener: () => {}, getElementById: () => ({ classList: { toggle: () => {}, add: () => {}, remove: () => {} }, textContent: '', style: {} }) },
    chrome: {
      storage: { session: { set: () => { order.push('session.set'); return Promise.resolve(); }, remove: () => { order.push('session.remove'); return Promise.resolve(); } } },
      permissions: { request: () => { order.push('permissions.request'); return Promise.resolve(true); } }
    },
    URL, Set, Map, setTimeout
  };
  sandbox.globalThis = sandbox; vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/lib.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/popup.js'), 'utf8') + '\nglobalThis.__ex = { requestOriginsSync };', sandbox);
  const p = sandbox.__ex.requestOriginsSync([{ url: 'https://example.org/p', active: false }]);
  assert.deepEqual(Array.from(order), ['session.set', 'permissions.request']);
  await p;
  assert.equal(order[2], 'session.remove');
});

test('B & D: 64-bit deterministic UIDs, collision suffixes, explicit uid preserved, single-item repeat deterministic', () => {
  const s1 = new Date('2026-12-20T10:00:00Z'), e1 = new Date('2026-12-20T10:45:00Z'), s2 = new Date('2026-12-20T12:00:00Z');
  const uidsOf = s => Array.from(s.matchAll(/^UID:(.+)\r$/gm), m => m[1]);
  const single1 = buildICS([{ start: s1, end: e1, summary: 'Read: A', url: 'https://example.com/a' }]);
  const single2 = buildICS([{ start: s1, end: e1, summary: 'Read: A', url: 'https://example.com/a' }]);
  assert.equal(uidsOf(single1)[0], uidsOf(single2)[0]);
  assert.match(uidsOf(single1)[0], /^sch-[0-9a-f]{16}(-\d+)?@harvester$/);
  const diffStart = buildICS([{ start: s2, end: new Date(s2.getTime() + 45*60000), summary: 'Read: A', url: 'https://example.com/a' }]);
  assert.notEqual(uidsOf(single1)[0], uidsOf(diffStart)[0]);
  const dup = buildICS([{ start: s1, end: e1, url: 'https://example.com/a' }, { start: s1, end: e1, url: 'https://example.com/a' }]);
  const dUids = uidsOf(dup);
  assert.notEqual(dUids[0], dUids[1]);
  assert.match(dUids[1], /^sch-[0-9a-f]{16}-2@harvester$/);
  const exp = buildICS([{ uid: 'custom@x', start: s1, end: e1 }, { uid: 'custom@x', start: s1, end: e1 }]);
  assert.deepEqual(uidsOf(exp), ['custom@x', 'custom-2@x']);
});

test('C: syncExportClick resets exportInFlight on pre-export throw and allows second click', () => {
  const warns = [];
  const listeners = {};
  const mkEl = id => ({ addEventListener: (ev, fn) => { listeners[id + ':' + ev] = fn; }, classList: { toggle: () => {}, add: () => {}, remove: () => {} }, textContent: '', style: {} });
  const sandbox = {
    console: { warn: (...a) => warns.push(a.join(' ')), log: () => {}, error: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { addEventListener: () => {}, getElementById: id => mkEl(id) },
    URL, Set, Map, setTimeout
  };
  sandbox.globalThis = sandbox; vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/lib.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/popup.js'), 'utf8') + '\nbindEvents(); globalThis.__ex = { state };', sandbox);
  const { state } = sandbox.__ex;
  state.items = [{ id: 'tab-1', title: 'T', url: 'https://example.com/a', type: 'TAB' }];
  state.selectedIds.add('tab-1');
  state.settings.page_doc_includes = null;
  Object.defineProperty(state.items[0], 'url', { get() { throw new Error('bad-url'); } });
  listeners['btn-save-md:click']();
  assert.equal(state.exportInFlight, false);
  assert.ok(warns.some(w => w.includes('[sch] exportClick')));
  state.items = [];
  listeners['btn-save-md:click']();
  assert.equal(state.exportInFlight, false);
});

test('E: loadSourceGuard drops stale source response when newer loadSource starts', () => {
  const g = createRequestGuard();
  const t1 = g.next('TABS');
  const t2 = g.next('BOOKMARKS');
  assert.equal(g.isCurrent(t1, 'TABS'), false);
  assert.equal(g.isCurrent(t2, 'BOOKMARKS'), true);
});
