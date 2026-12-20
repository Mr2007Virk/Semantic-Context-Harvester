const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

function makeBackupHarness({ throwLocal = false, throwChrome = false }) {
  const preV2 = { domain_preferences: { 'example.com': { status: 'skip' } }, page_overrides: { 'https://Example.com/Path/': { status: 'informative' } }, hide_skipped: true };
  const lsMap = new Map([['sch_studio_registry_v4', JSON.stringify(preV2)]]);
  const chromeWrites = [], warns = [], hideClasses = new Set();
  const sandbox = {
    console: { warn: (...a) => warns.push(a), log: () => {}, error: () => {} },
    localStorage: {
      getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => { if (throwLocal && k === 'sch_studio_registry_v4_backup_pre_v2') throw new Error('local quota'); lsMap.set(k, String(v)); }
    },
    chrome: { storage: { local: {
      get: async () => ({ sch_studio_registry_v4: JSON.parse(JSON.stringify(preV2)) }),
      set: async obj => { if (throwChrome && 'sch_studio_registry_v4_backup_pre_v2' in obj) throw new Error('chrome quota'); chromeWrites.push(obj); }
    } } },
    document: { addEventListener: () => {}, getElementById: id => ({ classList: { toggle: (cls, force) => { if (id === 'btn-hide-skipped') { if (force) hideClasses.add(cls); else hideClasses.delete(cls); } }, add: () => {}, remove: () => {} }, textContent: '', style: {} }) },
    URL, Set, Map
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/lib.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../extension/popup.js'), 'utf8') + '\nglobalThis.__loadSettings = loadSettings; globalThis.__getState = () => state;', sandbox);
  return { sandbox, lsMap, chromeWrites, warns, hideClasses };
}

test('loadSettings aborts migration and warns [sch] loadSettings:backup-chrome when chrome.storage backup throws', async () => {
  const h = makeBackupHarness({ throwChrome: true });
  await h.sandbox.__loadSettings();
  assert.equal(h.chromeWrites.length, 0);
  assert.equal(JSON.parse(h.lsMap.get('sch_studio_registry_v4')).schema_version, undefined);
  assert.notEqual(h.sandbox.__getState().settings.schema_version, 2);
  assert.ok(h.hideClasses.has('active-red'));
  assert.ok(h.warns.some(w => w[0] === '[sch] loadSettings:backup-chrome'));
});

test('loadSettings aborts migration and warns [sch] loadSettings:backup-local when localStorage backup throws', async () => {
  const h = makeBackupHarness({ throwLocal: true });
  await h.sandbox.__loadSettings();
  assert.equal(h.chromeWrites.length, 0);
  assert.equal(h.lsMap.has('sch_studio_registry_v4_backup_pre_v2'), false);
  assert.equal(JSON.parse(h.lsMap.get('sch_studio_registry_v4')).schema_version, undefined);
  assert.notEqual(h.sandbox.__getState().settings.schema_version, 2);
  assert.ok(h.hideClasses.has('active-red'));
  assert.ok(h.warns.some(w => w[0] === '[sch] loadSettings:backup-local'));
});
