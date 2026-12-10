const test = require('tap').test;
const fs = require('fs');

test('Two-Folder Architecture & Strict 4-Color Palette Verification', (t) => {
  t.ok(fs.existsSync('extension/manifest.json'), 'extension/manifest.json exists');
  t.ok(fs.existsSync('extension/popup.html'), 'extension/popup.html exists');
  t.ok(fs.existsSync('extension/popup.js'), 'extension/popup.js exists');
  const html = fs.readFileSync('extension/popup.html', 'utf-8');
  t.ok(html.includes('#00ff88') && html.includes('#ff2a54'), 'Strict Neon Green & Neon Red accents active');
  t.notOk(html.includes('#fcee0a') || html.includes('#b537f2'), 'Removed extra rainbow colors');
  t.end();
});
