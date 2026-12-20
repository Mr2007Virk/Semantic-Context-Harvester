const test = require('node:test');
const assert = require('node:assert/strict');
const { buildICS, computeCalWindow, buildOutlookCalUrl, buildYahooCalUrl, togglePageDocInclude } = require('../../extension/lib.js');

test('buildICS emits DTSTART+DTEND without DURATION, escapes \\ ; , newline, CRLF, and guards null/missing fields', () => {
  assert.doesNotThrow(() => buildICS([null, undefined, {}]));
  const out = buildICS([{ summary: 'A\\B;C,D', description: 'Line1\nLine2, semi; slash\\', start: new Date('2026-12-20T10:00:00Z'), end: new Date('2026-12-20T10:45:00Z') }]);
  assert.ok(out.includes('\r\n'));
  assert.match(out, /^UID:/m); assert.match(out, /^DTSTAMP:/m);
  assert.match(out, /^DTSTART:20261220T100000Z\r$/m);
  assert.match(out, /^DTEND:20261220T104500Z\r$/m);
  assert.doesNotMatch(out, /^DURATION[:;]/m);
  const unfolded = out.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('SUMMARY:A\\\\B\\;C\\,D'));
  assert.ok(unfolded.includes('DESCRIPTION:Line1\\nLine2\\, semi\\; slash\\\\'));
});

test('buildICS folds at <=75 UTF-8 octets without splitting multibyte characters', () => {
  const enc = new TextEncoder();
  const emojiTitle = '日本語テスト🎉'.repeat(12);
  const out = buildICS([{ summary: emojiTitle, description: '🚀'.repeat(40) }]);
  for (const rawLine of out.split('\r\n')) {
    if (!rawLine) continue;
    assert.ok(enc.encode(rawLine).length <= 75);
    assert.equal(rawLine.includes('\uFFFD'), false);
  }
  assert.ok(out.replace(/\r\n /g, '').includes('SUMMARY:' + emojiTitle));
});

test('Outlook and Yahoo URL builders honor selected #cal-offset window', () => {
  const baseMs = Date.parse('2026-12-20T00:00:00Z');
  const out15 = buildOutlookCalUrl({ title: 'Doc', url: 'https://x.org', ...computeCalWindow(15, baseMs) });
  const outDay = buildOutlookCalUrl({ title: 'Doc', url: 'https://x.org', ...computeCalWindow(1440, baseMs) });
  assert.ok(out15.includes(encodeURIComponent('2026-12-20T00:15:00.000Z')));
  assert.ok(outDay.includes(encodeURIComponent('2026-12-21T00:00:00.000Z')));
  const y180 = buildYahooCalUrl({ title: 'Doc', url: 'https://x.org', ...computeCalWindow(180, baseMs) });
  assert.ok(y180.includes('st=20261220T030000Z') && y180.includes('dur=0045'));
});

test('togglePageDocInclude enforces 1000-entry FIFO cap and re-click clears override', () => {
  let m = {};
  for (let i = 0; i < 1005; i++) m = togglePageDocInclude(m, 'https://ex.org/p/' + i, false, 1000);
  assert.equal(Object.keys(m).length, 1000);
  assert.equal('https://ex.org/p/0' in m, false);
  assert.equal('https://ex.org/p/1004' in m, true);
  m = togglePageDocInclude(m, 'https://ex.org/p/1004/', true, 1000);
  assert.equal('https://ex.org/p/1004' in m, false);
});
