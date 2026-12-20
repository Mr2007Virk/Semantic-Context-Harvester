(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.SCHLib = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

function getHostname(url) {
  try { return new URL(url).hostname.replace(/^www\./i, '') || 'local.page'; } catch { return 'local.page'; }
}

function normalizeUrl(url) {
  if (!url) return '';
  return String(url).trim().toLowerCase().split('#')[0].replace(/\/$/, '');
}

function normalizeTitle(title) {
  if (!title) return '';
  return String(title).trim().toLowerCase().replace(/\s+/g, ' ');
}

function windowSignature(title, url) {
  const t = normalizeTitle(title);
  const u = normalizeUrl(url);
  return `${getHostname(url)}::${t.slice(0, 24)}::${u.length > 32 ? u.slice(-32) : u}`;
}

function formatICSDate(date) { return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }

function buildICS(events) {
  const stamp = formatICSDate(new Date());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Semantic Context Harvester//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const ev of events) {
    lines.push('BEGIN:VEVENT', `UID:${ev.uid}`, `DTSTAMP:${stamp}`, `DTSTART:${formatICSDate(ev.start)}`, `DTEND:${formatICSDate(ev.end)}`, 'DURATION:PT45M', `SUMMARY:${ev.summary.replace(/[,;\\]/g, ' ')}`, `DESCRIPTION:${ev.description.replace(/\r?\n/g, '\\n')}`, `URL:${ev.url}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function escapeHTML(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Clean Studio exporters (Step 2b).
// NOTE: Intentionally NO Markdown escaping yet — mdEscapeTitle / mdEncodeUrl belong to Step 5 (R3).
function formatTxt(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  const blocks = entries.map(function (entry, idx) {
    const title = (entry && entry.title != null) ? String(entry.title) : '';
    const url = (entry && entry.url != null) ? String(entry.url) : '';
    return (idx + 1) + '. TITLE: ' + title + '\n   URL: ' + url;
  });
  return blocks.join('\n\n') + '\n';
}

function formatMd(entries, date) {
  // NOTE: No escaping yet (that is Step 5 / R3).
  const d = (typeof date === 'string' && date.trim())
    ? date.trim()
    : (date instanceof Date && !isNaN(date.getTime()))
      ? date.toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
  const lines = ['# Saved Research Collection (' + d + ')', ''];
  if (!Array.isArray(entries) || entries.length === 0) {
    return lines.join('\n');
  }
  const groups = new Map();
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    if (!item || !item.url) continue;
    const host = getHostname(item.url);
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(item);
  }
  for (const pair of groups.entries()) {
    const host = pair[0];
    const list = pair[1];
    lines.push('## ' + host + ' (' + list.length + ' pages)');
    for (let j = 0; j < list.length; j++) {
      const it = list[j];
      const title = it.title != null ? String(it.title) : String(it.url);
      lines.push('- **[' + title + '](' + it.url + ')**');
    }
    lines.push('');
  }
  return lines.join('\n');
}

  return {
    getHostname,
    normalizeUrl,
    normalizeTitle,
    windowSignature,
    formatICSDate,
    buildICS,
    escapeHTML,
    formatTxt,
    formatMd
  };
});
