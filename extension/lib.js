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

  if (out.include_doc_summaries === undefined) out.include_doc_summaries = true;
  else if (typeof out.include_doc_summaries !== 'boolean') { out.include_doc_summaries = Boolean(out.include_doc_summaries); changed = true; }

  const rawDocInc = (src.page_doc_includes && typeof src.page_doc_includes === 'object' && !Array.isArray(src.page_doc_includes)) ? src.page_doc_includes : {};
  if (src.page_doc_includes !== undefined && (!src.page_doc_includes || typeof src.page_doc_includes !== 'object' || Array.isArray(src.page_doc_includes))) changed = true;
  const normDocInc = {};
  for (const k of Object.keys(rawDocInc)) {
    const nk = normalizeUrl(k);
    if (!nk) { changed = true; continue; }
    if (nk !== k) changed = true;
    normDocInc[nk] = Boolean(rawDocInc[k]);
  }
  const incKeys = Object.keys(normDocInc);
  if (incKeys.length > 1000) {
    changed = true;
    for (let i = 0; i < incKeys.length - 1000; i++) delete normDocInc[incKeys[i]];
  }
  out.page_doc_includes = normDocInc;
  if ('director_endpoint' in out) { delete out.director_endpoint; changed = true; }
  if ('vector_endpoint' in out) { delete out.vector_endpoint; changed = true; }
  out.schema_version = 2;

  return { settings: out, changed: changed, collisions: collisions };
}

function normalizeTitle(title) {
  if (!title) return '';
  return String(title).trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatICSDate(date) {
  const d = (date instanceof Date && !isNaN(date.getTime())) ? date : new Date();
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeICSText(val) {
  return String(val ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

function foldICSLine(line) {
  const enc = new TextEncoder();
  const str = String(line ?? '');
  if (enc.encode(str).length <= 75) return str;
  const chunks = [];
  let cur = '', curBytes = 0;
  for (const ch of str) {
    const bLen = enc.encode(ch).length;
    if (curBytes + bLen > 75 && cur.length > 0) {
      chunks.push(cur); cur = ' ' + ch; curBytes = 1 + bLen;
    } else { cur += ch; curBytes += bLen; }
  }
  if (cur) chunks.push(cur);
  return chunks.join('\r\n');
}

function fnv1a32Hex(str, seed = 0x811c9dc5) {
  let h = seed >>> 0;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function makeDeterministicUid(ev, startDate) {
  const o = ev || {};
  const base = normalizeUrl(o.url) || String(o.summary ?? o.title ?? 'study-block').trim();
  const input = base + '|' + formatICSDate(startDate);
  return 'sch-' + fnv1a32Hex(input, 0x811c9dc5) + fnv1a32Hex(input, 0x9e3779b9) + '@harvester';
}

function buildICS(events) {
  const stamp = formatICSDate(new Date());
  const rawLines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Semantic Context Harvester//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  const list = Array.isArray(events) ? events : [];
  const usedUids = new Map();
  for (let i = 0; i < list.length; i++) {
    const ev = list[i] || {};
    const start = (ev.start instanceof Date && !isNaN(ev.start.getTime())) ? ev.start : new Date();
    const end = (ev.end instanceof Date && !isNaN(ev.end.getTime())) ? ev.end : new Date(start.getTime() + 45 * 60000);
    const baseUid = ev.uid ? String(ev.uid) : makeDeterministicUid(ev, start);
    const seen = (usedUids.get(baseUid) || 0) + 1;
    usedUids.set(baseUid, seen);
    let uid = baseUid;
    if (seen > 1) {
      const at = baseUid.indexOf('@');
      uid = at > 0 ? (baseUid.slice(0, at) + '-' + seen + baseUid.slice(at)) : (baseUid + '-' + seen);
    }
    const summary = escapeICSText(ev.summary ?? ev.title ?? 'Study Block');
    const description = escapeICSText(ev.description ?? '');
    rawLines.push('BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp, 'DTSTART:' + formatICSDate(start), 'DTEND:' + formatICSDate(end), 'SUMMARY:' + summary, 'DESCRIPTION:' + description);
    if (ev.url) rawLines.push('URL:' + String(ev.url).replace(/\r|\n/g, ''));
    rawLines.push('END:VEVENT');
  }
  rawLines.push('END:VCALENDAR');
  return rawLines.map(foldICSLine).join('\r\n') + '\r\n';
}

function computeCalWindow(offsetMinutes, nowMs) {
  const base = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now();
  const mins = Number(offsetMinutes);
  const validMins = (!isNaN(mins) && mins > 0) ? mins : 60;
  const start = new Date(base + validMins * 60000);
  const end = new Date(start.getTime() + 45 * 60000);
  return { start, end };
}

function buildGoogleCalUrl(opts) {
  const o = opts || {}, { start, end } = computeCalWindow(60);
  const s = o.start instanceof Date ? o.start : start, e = o.end instanceof Date ? o.end : end;
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent('Read: ' + (o.title ?? '')) + '&dates=' + formatICSDate(s) + '/' + formatICSDate(e) + '&details=' + encodeURIComponent(o.url ?? '');
}

function buildOutlookCalUrl(opts) {
  const o = opts || {}, { start, end } = computeCalWindow(60);
  const s = o.start instanceof Date ? o.start : start, e = o.end instanceof Date ? o.end : end;
  return 'https://outlook.live.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent&subject=' + encodeURIComponent('Read: ' + (o.title ?? '')) + '&startdt=' + encodeURIComponent(s.toISOString()) + '&enddt=' + encodeURIComponent(e.toISOString()) + '&body=' + encodeURIComponent(o.url ?? '');
}

function buildYahooCalUrl(opts) {
  const o = opts || {}, { start, end } = computeCalWindow(60);
  const s = o.start instanceof Date ? o.start : start, e = o.end instanceof Date ? o.end : end;
  const durMins = Math.max(1, Math.round((e.getTime() - s.getTime()) / 60000));
  const dur = String(Math.floor(durMins / 60)).padStart(2, '0') + String(durMins % 60).padStart(2, '0');
  return 'https://calendar.yahoo.com/?v=60&title=' + encodeURIComponent('Read: ' + (o.title ?? '')) + '&st=' + formatICSDate(s) + '&dur=' + dur + '&desc=' + encodeURIComponent(o.url ?? '');
}

function togglePageDocInclude(mapObj, rawUrl, currentEffective, maxEntries = 1000) {
  const next = Object.assign({}, mapObj || {});
  const k = normalizeUrl(rawUrl);
  if (!k) return next;
  if (Object.prototype.hasOwnProperty.call(next, k)) { delete next[k]; return next; }
  next[k] = !Boolean(currentEffective);
  const keys = Object.keys(next);
  for (let i = 0; i < keys.length - maxEntries; i++) delete next[keys[i]];
  return next;
}

function escapeHTML(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function matchesSearchQuery(item, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return true;
  const title = String(item?.title ?? '').toLowerCase(), rawUrl = String(item?.url ?? '').toLowerCase();
  const host = getHostname(item?.url || '').toLowerCase();
  let pathPart = rawUrl;
  try { const u = new URL(String(item?.url ?? '')); pathPart = (u.pathname + u.search + u.hash).toLowerCase(); } catch (_) {}
  return title.includes(q) || host.includes(q) || pathPart.includes(q) || rawUrl.includes(q);
}

function countWords(text) {
  const t = String(text ?? '').trim();
  return t ? t.split(/\s+/).length : 0;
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

function isCurrentWindowActive(tab, currentWindowId) {
  if (!tab || tab.active !== true) return false;
  if (currentWindowId === undefined || currentWindowId === null) return true;
  return tab.windowId === currentWindowId;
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

function pruneRestoredSelection(savedIds, items, source, savedSource, ts, now, maxAgeMs = 120000) {
  if (!Array.isArray(savedIds) || !Array.isArray(items) || !source || source !== savedSource) return [];
  if (typeof ts !== 'number' || typeof now !== 'number' || !Number.isFinite(ts) || !Number.isFinite(now)) return [];
  if (now < ts || now - ts > maxAgeMs) return [];
  const valid = new Set(items.map(it => it && it.id).filter(Boolean));
  const out = [], seen = new Set();
  for (const id of savedIds.slice(0, 2000)) {
    if (typeof id === 'string' && valid.has(id) && !seen.has(id)) { seen.add(id); out.push(id); }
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
    createRequestGuard,
    escapeICSText,
    foldICSLine,
    computeCalWindow,
    buildGoogleCalUrl,
    buildOutlookCalUrl,
    buildYahooCalUrl,
    togglePageDocInclude,
    matchesSearchQuery,
    countWords,
    fnv1a32Hex,
    makeDeterministicUid,
    isCurrentWindowActive,
    pruneRestoredSelection
  };
});
