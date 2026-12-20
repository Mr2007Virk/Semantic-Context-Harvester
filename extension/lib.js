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

function mdEscapeTitle(title) {
  return String(title ?? '').replace(/\r?\n+/g, ' ').replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

function mdUnescapeTitle(str) {
  return String(str ?? '').replace(/\\([\\\[\]\*])/g, '$1');
}

function mdEncodeUrl(url) {
  return String(url ?? '').trim().replace(/%(28|29)/gi, '%25$1').replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20');
}

function mdDecodeUrl(url) {
  return String(url ?? '').trim().replace(/%28/gi, '(').replace(/%29/gi, ')').replace(/%25(28|29)/gi, '%$1');
}

function formatMd(entries, date) {
  const d = (typeof date === 'string' && date.trim())
    ? date.trim()
    : (date instanceof Date && !isNaN(date.getTime()))
      ? date.toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
  const lines = ['# Saved Research Collection (' + d + ')', ''];
  if (!Array.isArray(entries) || entries.length === 0) return lines.join('\n');
  const groups = new Map();
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    if (!item || !item.url) continue;
    const host = getHostname(item.url);
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(item);
  }
  for (const pair of groups.entries()) {
    const host = pair[0], list = pair[1];
    lines.push('## ' + host + ' (' + list.length + ' pages)');
    for (let j = 0; j < list.length; j++) {
      const it = list[j];
      const title = it.title != null ? String(it.title) : String(it.url);
      lines.push('- **[' + mdEscapeTitle(title) + '](' + mdEncodeUrl(it.url) + ')**');
      if (it.overview) lines.push('  > *Overview:* ' + String(it.overview).replace(/\r?\n+/g, ' '));
      if (it.keyNote) lines.push('  > *Key Notes:* ' + String(it.keyNote).replace(/\r?\n+/g, ' '));
    }
    lines.push('');
  }
  return lines.join('\n');
}

function parseSavedContent(text) {
  const src = String(text ?? ''), out = [];
  const numRx = /^\s*\d+\.\s*TITLE:\s*(.*?)\r?\n\s*URL:\s*(\S+)/gim;
  let m, foundTxt = false;
  while ((m = numRx.exec(src)) !== null) { foundTxt = true; out.push({ title: m[1].trim(), url: m[2].trim() }); }
  if (foundTxt) return out;
  for (const rawLine of src.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('>') || trimmed.startsWith('#')) continue;
    let s = trimmed.replace(/^(?:[-*+]|\d+\.)\s+/, '').trim();
    if (s.startsWith('**') && s.endsWith('**') && s.length > 4) s = s.slice(2, -2).trim();
    if (s.startsWith('[') && s.endsWith(')')) {
      let splitAt = -1;
      for (let i = 1; i < s.length - 8; i++) {
        if (s[i] === ']' && s[i + 1] === '(' && /^https?:\/\//i.test(s.slice(i + 2))) {
          let bs = 0;
          for (let k = i - 1; k >= 0 && s[k] === '\\'; k--) bs++;
          if (bs % 2 === 0) splitAt = i;
        }
      }
      if (splitAt !== -1) {
        const rawTitle = mdUnescapeTitle(s.slice(1, splitAt)), rawUrl = mdDecodeUrl(s.slice(splitAt + 2, -1));
        out.push({ title: rawTitle || rawUrl, url: rawUrl }); continue;
      }
    }
    const uMatch = trimmed.match(/(https?:\/\/\S+)/i);
    if (uMatch) { const url = uMatch[1]; out.push({ title: trimmed.replace(url, '').trim() || url, url }); }
  }
  return out;
}

function toOriginPattern(url) {
  try {
    const u = new URL(String(url ?? '').trim());
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return '';
    return u.protocol + '//' + u.hostname + '/*';
  } catch (_) { return ''; }
}

function collectNeededOrigins(items, heldOrigins) {
  const held = new Set(heldOrigins || []), seen = new Set(), out = [];
  for (const it of (items || [])) {
    if (!it || it.active === true) continue;
    const pat = toOriginPattern(typeof it === 'string' ? it : it.url);
    if (!pat || held.has(pat) || seen.has(pat)) continue;
    seen.add(pat); out.push(pat);
  }
  return out;
}

function createRequestGuard() {
  let seq = 0;
  return {
    next(ctxKey) { seq += 1; return { id: seq, ctxKey: String(ctxKey ?? '') }; },
    isCurrent(tok, activeCtxKey) { return Boolean(tok && tok.id === seq && tok.ctxKey === String(activeCtxKey ?? '')); },
    invalidate() { seq += 1; }
  };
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
    formatMd,
    mdEscapeTitle,
    mdEncodeUrl,
    parseSavedContent,
    toOriginPattern,
    collectNeededOrigins,
    createRequestGuard
  };
});
