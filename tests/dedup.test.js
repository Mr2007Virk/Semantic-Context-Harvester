const test = require('tap').test;
const fs = require('fs');

function normalizeUrl(url) {
  if (!url) return '';
  return String(url).trim().toLowerCase().split('#')[0].replace(/\/$/, '');
}

test('Studio v3.0 Minimal Black/White & Neon Sideline Verification', (t) => {
  t.ok(fs.existsSync('manifest.json'), 'Root manifest.json exists');
  t.ok(fs.existsSync('popup.html'), 'Root popup.html exists');
  t.ok(fs.existsSync('popup.js'), 'Root popup.js exists');

  const html = fs.readFileSync('popup.html', 'utf-8');
  t.ok(html.includes('neon-sideline'), 'Cyberpunk/Gemini Neon Sideline drawer is present');
  t.notOk(html.includes('PREDATORSENSE'), 'Zero PredatorSense/HUD slop in UI');

  const u1 = normalizeUrl('https://github.com/Mr2007Virk/Semantic-Context-Harvester/');
  const u2 = normalizeUrl('https://github.com/Mr2007Virk/Semantic-Context-Harvester#readme');
  t.equal(u1, u2, 'URLs normalize identically across trailing slashes and hashes');
  t.end();
});
