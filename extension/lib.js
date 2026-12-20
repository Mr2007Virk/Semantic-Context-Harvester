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

function legacyNormalizeUrl(url) {
  if (!url) return '';
  return String(url).trim().toLowerCase().split('#')[0].replace(/\/$/, '');
}

// Y5: Canonical URL identity preserving path case, percent-encoding, query order, and #fragment.
function normalizeUrl(input) {
  if (!input) return '';
  const trimmed = String(input).trim();
  if (!trimmed) return '';
  let u;
  try {
    u = new URL(trimmed);
  } catch (_) {
    return trimmed;
  }
  const pathPart = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
  if (u.origin !== 'null') {
    return u.origin + pathPart + u.search + u.hash;
  }
  const prefix = u.href.startsWith(u.protocol + '//')
    ? u.protocol + '//' + u.host.toLowerCase()
    : u.protocol;
  return prefix + pathPart + u.search + u.hash;
}

// Y7: Pure settings migration to schema_version 2.
function migrateSettings(settings) {
  const src = (settings && typeof settings === 'object' && !Array.isArray(settings)) ? settings : {};
  const out = JSON.parse(JSON.stringify(src));
  let changed = (out.schema_version !== 2);
  const collisions = [];

  if (!out.domain_preferences || typeof out.domain_preferences !== 'object' || Array.isArray(out.domain_preferences)) {
    if (out.domain_preferences !== undefined) changed = true;
    out.domain_preferences = {};
  }

  const rawOverrides = (src.page_overrides && typeof src.page_overrides === 'object' && !Array.isArray(src.page_overrides))
    ? src.page_overrides
    : {};
  if (!src.page_overrides || typeof src.page_overrides !== 'object' || Array.isArray(src.page_overrides)) {
    if (src.page_overrides !== undefined) changed = true;
  }

  const newOverrides = {};
  const originKeys = {};

  function isSkip(val) {
    if (val === 'skip') return true;
    return Boolean(val && typeof val === 'object' && val.status === 'skip');
  }

  for (const oldKey of Object.keys(rawOverrides)) {
    const clonedVal = JSON.parse(JSON.stringify(rawOverrides[oldKey]));
    const newKey = normalizeUrl(oldKey);
    if (!newKey) {
      changed = true;
      continue;
    }
    if (newKey !== oldKey) {
      changed = true;
    }
    if (Object.prototype.hasOwnProperty.call(newOverrides, newKey)) {
      changed = true;
      const existingVal = newOverrides[newKey];
      if (!isSkip(existingVal) && isSkip(clonedVal)) {
        newOverrides[newKey] = clonedVal;
      }
      originKeys[newKey].push(oldKey);
      collisions.push({
        key: newKey,
        keys: originKeys[newKey].slice(),
        keptStatus: isSkip(newOverrides[newKey]) ? 'skip' : (newOverrides[newKey] && newOverrides[newKey].status) || newOverrides[newKey]
      });
    } else {
      newOverrides[newKey] = clonedVal;
      originKeys[newKey] = [oldKey];
    }
  }

  out.page_overrides = newOverrides;
  out.schema_version = 2;

  return {
    settings: out,
    changed: changed,
    collisions: collisions
  };
}

function normalizeTitle(title) {
  if (!title) return '';
  return String(title).trim().toLowerCase().replace(/\s+/g, ' ');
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
    legacyNormalizeUrl,
    normalizeTitle,
    migrateSettings,
    formatICSDate,
    buildICS,
    escapeHTML,
    formatTxt,
    formatMd
  };
});
