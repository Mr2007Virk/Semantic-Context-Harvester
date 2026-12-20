const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

function bootPopupSandbox() {
  const warns = [], reqCalls = [];
  let asyncReached = false;
  const sandbox = {
    console: { warn: (...a) => warns.push(a), log: () => {}, error: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    chrome: {
      permissions: {
        contains: async () => false,
        request: async ({ origins }) => { reqCalls.push({ origins, syncTick: !asyncReached }); return true; }
      },
      storage: {
        local: { get: async () => ({}), set: async () => {} },
        session: {
          get: async () => { throw new Error('session get fail'); },
          set: async () => { throw new Error('session set fail'); }
        }
      }
    },
    document: { addEventListener: () => {}, getElementById: () => ({ classList: { toggle: () => {}, add: () => {}, remove: () => {} }, textContent: '', style: {} }) },
    URL, Set, Map, setTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/lib.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/popup.js'), 'utf8') + '\nglobalThis.__api = { requestOriginsSync, saveSessionState, loadSessionState, state };', sandbox);
  return { sandbox, warns, reqCalls, markAsync: () => { asyncReached = true; } };
}

test('requestOriginsSync invokes chrome.permissions.request synchronously before await and records heldOrigins', async () => {
  const h = bootPopupSandbox();
  const p = h.sandbox.__api.requestOriginsSync([
    { url: 'https://alpha.example/1', active: false },
    { url: 'https://beta.example/2', active: false },
    { url: 'https://active.example/3', active: true }
  ]);
  assert.equal(h.reqCalls.length, 1);
  assert.equal(h.reqCalls[0].syncTick, true);
  assert.deepEqual(Array.from(h.reqCalls[0].origins), ['https://alpha.example/*', 'https://beta.example/*']);
  h.markAsync();
  assert.equal(await p, true);
  assert.equal(h.sandbox.__api.state.heldOrigins.has('https://alpha.example/*'), true);
});

test('saveSessionState and loadSessionState emit tagged [sch] warnings on session storage failure', async () => {
  const h = bootPopupSandbox();
  await h.sandbox.__api.saveSessionState();
  assert.equal(await h.sandbox.__api.loadSessionState(), 'TABS');
  assert.ok(h.warns.some(w => w[0] === '[sch] session:save'));
  assert.ok(h.warns.some(w => w[0] === '[sch] session:load'));
});
