const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const CLI = path.join(__dirname, '../dedupe.js');

test('dedupe CLI deduplicates by canonical URL keeping first occurrence, preserving path case and #fragment', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sch-dedup-'));
  const f1 = path.join(dir, 'a.txt'), f2 = path.join(dir, 'b.md'), outTxt = path.join(dir, 'clean.txt');
  fs.writeFileSync(f1, '1. TITLE: First Docs\n   URL: https://example.com/docs/\n\n2. TITLE: Upper Page\n   URL: https://example.com/Page\n\n3. TITLE: Lower page\n   URL: https://example.com/page\n');
  fs.writeFileSync(f2, '# Legacy\n## example.com (3 pages)\n- **[Duplicate Docs](https://example.com/docs)**\n- **[SPA A](https://example.com/spa#a)**\n- **[SPA B](https://example.com/spa#b)**\n');
  const rTxt = spawnSync(process.execPath, [CLI, f1, f2, '--out', outTxt, '--format', 'txt'], { encoding: 'utf8' });
  assert.equal(rTxt.status, 0);
  assert.match(rTxt.stderr, /6 in, 5 out, 1 duplicates/);
  const bodyTxt = fs.readFileSync(outTxt, 'utf8');
  assert.ok(bodyTxt.includes('TITLE: First Docs') && !bodyTxt.includes('Duplicate Docs'));
  assert.ok(bodyTxt.includes('https://example.com/Page') && bodyTxt.includes('https://example.com/page'));
  assert.ok(bodyTxt.includes('https://example.com/spa#a') && bodyTxt.includes('https://example.com/spa#b'));
  const rMd = spawnSync(process.execPath, [CLI, f2, '--format', 'md'], { encoding: 'utf8' });
  assert.equal(rMd.status, 0);
  assert.ok(rMd.stdout.includes('# Saved Research Collection'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dedupe CLI parses legacy unescaped md and exits non-zero on unreadable input', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sch-dedup2-'));
  const leg = path.join(dir, 'legacy.md');
  fs.writeFileSync(leg, '- **[Self-driving (2026) [beta]](https://en.wikipedia.org/wiki/Rust_(programming_language))**\n');
  const ok = spawnSync(process.execPath, [CLI, leg, '--format', 'txt'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.ok(ok.stdout.includes('TITLE: Self-driving (2026) [beta]'));
  assert.ok(ok.stdout.includes('https://en.wikipedia.org/wiki/Rust_(programming_language)'));
  const bad = spawnSync(process.execPath, [CLI, path.join(dir, 'missing.txt')], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Error reading/);
  fs.rmSync(dir, { recursive: true, force: true });
});
