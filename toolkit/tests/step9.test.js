const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRequestGuard, isCurrentWindowActive, formatICSDate, buildICS } = require('../../extension/lib.js');

test('A: shared createRequestGuard drops stale pre-await click token when another row is clicked or invalidated', () => {
  const g = createRequestGuard();
  const tokA = g.next('COLLECTION:TABS:tab-A');
  const tokB = g.next('COLLECTION:TABS:tab-B');
  assert.equal(g.isCurrent(tokA, 'COLLECTION:TABS:tab-A'), false);
  assert.equal(g.isCurrent(tokA, 'COLLECTION:TABS:tab-B'), false);
  assert.equal(g.isCurrent(tokB, 'COLLECTION:TABS:tab-B'), true);
  g.invalidate();
  assert.equal(g.isCurrent(tokB, 'COLLECTION:TABS:tab-B'), false);
});

test('B: isCurrentWindowActive returns true only for active tab in the current window', () => {
  assert.equal(isCurrentWindowActive({ active: true, windowId: 10 }, 10), true);
  assert.equal(isCurrentWindowActive({ active: true, windowId: 20 }, 10), false);
  assert.equal(isCurrentWindowActive({ active: false, windowId: 10 }, 10), false);
});

test('C: exportAndMaybeClose re-entry guard clears exportInFlight in finally even when download throws', async () => {
  class TestURL extends URL {
    static createObjectURL() { throw new Error('boom'); }
    static revokeObjectURL() {}
  }
  const sandbox = {
    console: { warn: () => {}, log: () => {}, error: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { addEventListener: () => {}, getElementById: () => ({ classList: { toggle: () => {}, add: () => {}, remove: () => {} }, textContent: '', style: {} }) },
    Blob, URL: TestURL, Set, Map, setTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/lib.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/popup.js'), 'utf8') + '\nglobalThis.__ex = { state, exportAndMaybeClose };', sandbox);
  const { state, exportAndMaybeClose } = sandbox.__ex;
  state.items = [{ id: 'tab-1', title: 'T', url: 'https://example.com/a', type: 'BOOKMARK' }];
  state.selectedIds.add('tab-1');
  state.exportInFlight = true;
  await assert.rejects(() => exportAndMaybeClose('TXT', false), /boom/);
  assert.equal(state.exportInFlight, false);
});

test('D: formatICSDate emits UTC Z and buildICS emits deterministic UIDs while honoring explicit ev.uid', () => {
  const s1 = new Date('2026-12-20T10:00:00Z'), e1 = new Date('2026-12-20T10:45:00Z');
  const s2 = new Date('2026-12-20T12:00:00Z');
  assert.match(formatICSDate(s1), /^\d{8}T\d{6}Z$/);
  const ics1 = buildICS([{ summary: 'Focus', url: 'https://example.com/a/', start: s1, end: e1 }]);
  const ics2 = buildICS([{ summary: 'Focus', url: 'https://example.com/a', start: s1, end: e1 }]);
  const ics3 = buildICS([{ summary: 'Focus', url: 'https://example.com/a', start: s2, end: new Date(s2.getTime() + 45 * 60000) }]);
  const ics4 = buildICS([{ uid: 'custom-uid@test', summary: 'Focus', start: s1, end: e1 }]);
  for (const tag of ['DTSTAMP', 'DTSTART', 'DTEND']) assert.match(ics1, new RegExp('^' + tag + ':\\d{8}T\\d{6}Z\\r$', 'm'));
  const uidOf = s => s.match(/^UID:(.+)\r$/m)[1];
  assert.equal(uidOf(ics1), uidOf(ics2));
  assert.notEqual(uidOf(ics1), uidOf(ics3));
  assert.equal(uidOf(ics4), 'custom-uid@test');
});
