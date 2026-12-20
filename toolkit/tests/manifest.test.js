const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');

test('manifest.json is MV3 v4.2.0 matching package.json, clean of key/downloads/static hosts, with valid 16/48/128 PNG icons', () => {
  const extDir = path.join(__dirname, '../../extension');
  const mf = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
  assert.equal(mf.manifest_version, 3);
  assert.equal(mf.version, '4.2.0');
  assert.equal(mf.version, pkg.version);
  assert.equal('key' in mf, false);
  assert.equal('host_permissions' in mf, false);
  assert.deepEqual(mf.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert.equal(mf.permissions.includes('downloads'), false);
  for (const sz of [16, 48, 128]) {
    const rel = mf.icons[String(sz)];
    assert.equal(rel, mf.action.default_icon[String(sz)]);
    const buf = fs.readFileSync(path.join(extDir, rel));
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(buf.readUInt32BE(16), sz);
    assert.equal(buf.readUInt32BE(20), sz);
  }
});
