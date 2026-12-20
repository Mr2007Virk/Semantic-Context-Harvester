const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

test('loadSettings aborts migration and does not write v2 settings when pre_v2 backup throws', async () => {
  const preV2 = { domain_preferences: { 'example.com': { status: 'skip' } }, page_overrides: { 'https://Example.com/Path/': { status: 'informative' } }, hide_skipped: true };
  const lsMap = new Map([['sch_studio_registry_v4', JSON.stringify(preV2)]]);
  const chromeWrites = [], warns = [], hideClasses = new Set();
  const sandbox = {
    console: { warn: (...a) => warns.push(a), log: () => {}, error: () => {} },
    localStorage: { getItem: k => (lsMap.has(k) ? lsMap.get(k) : null), setItem: (k, v) => lsMap.set(k, String(v)) },
    chrome: { storage: { local: {
      get: async () => ({ sch_studio_registry_v4: JSON.parse(JSON.stringify(preV2)) }),
      set: async obj => { if ('sch_studio_registry_v4_backup_pre_v2' in obj) throw new Error('backup write failed'); chromeWrites.push(obj); }
    } } },
    document: { addEventListener: () => {}, getElementById: id => ({ classList: { toggle: (cls, force) => { if (id === 'btn-hide-skipped') { if (force) hideClasses.add(cls); else hideClasses.delete(cls); } }, add: () => {}, remove: () => {} }, textContent: '', style: {} }) },
    URL, Set, Map
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/lib.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/popup.js'), 'utf8') + '\nglobalThis.__loadSettings = loadSettings; globalThis.__getState = () => state;', sandbox);
  await sandbox.__loadSettings();
  assert.equal(chromeWrites.length, 0);
  assert.equal(JSON.parse(lsMap.get('sch_studio_registry_v4')).schema_version, undefined);
  assert.notEqual(sandbox.__getState().settings.schema_version, 2);
  assert.equal(sandbox.__getState().settings.hide_skipped, true);
  assert.ok(hideClasses.has('active-red'));
  assert.ok(warns.some(w => String(w[0]).startsWith('[sch]')));
});
