const STORAGE_KEY = 'tab_reading_studio_v3';

const state = {
  activePage: 'COLLECTION',
  source: 'TABS',
  viewMode: 'GROUPED',
  items: [],
  selectedIds: new Set(),
  collapsedHosts: new Set(),
  matchedIds: new Set(),
  highlightMatches: false,
  filterOnlyMatches: false,
  searchQuery: '',
  activeItem: null,
  lockedItemId: null,
  scrapeCache: new Map(),
  uploadedRawEntries: [],
  deduplicatedEntries: [],
  settings: { domain_preferences: {}, page_overrides: {}, hide_skipped: false }
};

document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  bindEvents();
  await loadSource('TABS');
});

async function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) Object.assign(state.settings, JSON.parse(raw));
    if (chrome?.storage?.local) {
      const s = await chrome.storage.local.get([STORAGE_KEY]);
      if (s && s[STORAGE_KEY]) Object.assign(state.settings, s[STORAGE_KEY]);
    }
  } catch (e) { console.warn(e); }
  const hideBtn = document.getElementById('btn-hide-skipped');
  if (hideBtn) hideBtn.classList.toggle('active-pill', Boolean(state.settings.hide_skipped));
}

async function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    if (chrome?.storage?.local) await chrome.storage.local.set({ [STORAGE_KEY]: state.settings });
  } catch (e) { console.warn(e); }
  const hideBtn = document.getElementById('btn-hide-skipped');
  if (hideBtn) hideBtn.classList.toggle('active-pill', Boolean(state.settings.hide_skipped));
}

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

function getEffectiveRule(item) {
  const u = normalizeUrl(item.url);
  if (state.settings.page_overrides[u]) return state.settings.page_overrides[u].status;
  const h = getHostname(item.url);
  if (state.settings.domain_preferences[h]) return state.settings.domain_preferences[h].status;
  return 'informative';
}

function switchPage(pageName) {
  state.activePage = pageName;
  document.getElementById('page-collection').classList.toggle('hidden', pageName !== 'COLLECTION');
  document.getElementById('page-studio').classList.toggle('hidden', pageName !== 'STUDIO');
  document.getElementById('btn-page-collection').classList.toggle('active-page', pageName === 'COLLECTION');
  document.getElementById('btn-page-studio').classList.toggle('active-page', pageName === 'STUDIO');
}

async function loadSource(src) {
  state.source = src;
  state.selectedIds.clear();
  state.filterOnlyMatches = false;
  state.items = [];

  if (src === 'TABS' && chrome?.tabs) {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    state.items = tabs.filter(t => t.url && /^https?:\/\//i.test(t.url)).map(t => ({
      id: `tab-${t.id}`, rawId: t.id, title: t.title || t.url, url: t.url, type: 'TAB'
    }));
  } else if (src === 'BOOKMARKS' && chrome?.bookmarks) {
    const tree = await chrome.bookmarks.getTree();
    const walk = nodes => {
      for (const n of nodes) {
        if (n.url && /^https?:\/\//i.test(n.url)) state.items.push({ id: `bm-${n.id}`, rawId: n.id, title: n.title || n.url, url: n.url, type: 'BOOKMARK' });
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
  } else if (src === 'READING' && chrome?.readingList) {
    const list = await chrome.readingList.query({});
    state.items = list.map((e, i) => ({ id: `rl-${i}`, rawId: e.url, title: e.title || e.url, url: e.url, type: 'READING' }));
  }
  renderCollection();
}

function getVisibleItems() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.items.filter(item => {
    if (state.settings.hide_skipped && getEffectiveRule(item) === 'skip') return false;
    if (state.filterOnlyMatches && !state.matchedIds.has(item.id)) return false;
    if (!q) return true;
    return (item.title || '').toLowerCase().includes(q) || getHostname(item.url).toLowerCase().includes(q);
  });
}

function renderCollection() {
  const listEl = document.getElementById('collection-list');
  listEl.innerHTML = '';

  const visible = getVisibleItems();
  document.getElementById('selected-counter').textContent = `${state.selectedIds.size} of ${visible.length} selected`;
  const masterChk = document.getElementById('chk-select-all');
  if (masterChk) masterChk.checked = visible.length > 0 && visible.every(i => state.selectedIds.has(i.id));

  if (!visible.length) {
    listEl.innerHTML = `<div style="padding:32px 12px; text-align:center; color:var(--fg-dim); font-size:11px;">No pages in this view.</div>`;
    return;
  }

  if (state.viewMode === 'FLAT') {
    const wrap = document.createElement('div');
    wrap.className = 'site-group';
    for (const item of visible) wrap.appendChild(createWebRow(item));
    listEl.appendChild(wrap);
    return;
  }

  const byHost = new Map();
  for (const item of visible) {
    const h = getHostname(item.url);
    if (!byHost.has(h)) byHost.set(h, []);
    byHost.get(h).push(item);
  }

  for (const [host, group] of byHost.entries()) {
    const siteStatus = state.settings.domain_preferences[host]?.status || 'informative';
    const isCollapsed = state.collapsedHosts.has(host);
    const allChecked = group.length > 0 && group.every(i => state.selectedIds.has(i.id));

    const groupEl = document.createElement('div');
    groupEl.className = 'site-group';

    const bar = document.createElement('div');
    bar.className = 'site-group-bar';
    bar.innerHTML = `
      <div class="site-bar-left">
        <button class="chevron-btn" data-action="collapse" data-host="${escapeHTML(host)}">${isCollapsed ? '▸' : '▾'}</button>
        <input type="checkbox" class="chk-box host-chk" data-host="${escapeHTML(host)}" ${allChecked ? 'checked' : ''}>
        <span class="site-host-label">${escapeHTML(host)}</span>
        <span class="site-count-pill">${group.length}</span>
      </div>
      <div class="site-bar-right">
        <button class="micro-toggle ${siteStatus === 'informative' ? 'useful-on' : ''}" data-action="host-useful" data-host="${escapeHTML(host)}">Useful</button>
        <button class="micro-toggle ${siteStatus === 'skip' ? 'skip-on' : ''}" data-action="host-skip" data-host="${escapeHTML(host)}">Skip</button>
      </div>
    `;
    groupEl.appendChild(bar);

    const rowsWrap = document.createElement('div');
    rowsWrap.className = `group-pages ${isCollapsed ? 'collapsed' : ''}`;
    for (const item of group) rowsWrap.appendChild(createWebRow(item));

    groupEl.appendChild(rowsWrap);
    listEl.appendChild(groupEl);
  }
}

function createWebRow(item) {
  const isChecked = state.selectedIds.has(item.id);
  const isLocked = state.lockedItemId === item.id;
  const isMatched = state.highlightMatches && state.matchedIds.has(item.id);

  const row = document.createElement('div');
  row.className = `web-row ${isLocked ? 'locked-row' : ''} ${isMatched ? 'matched-item' : ''}`;
  row.innerHTML = `
    <div class="row-left">
      <input type="checkbox" class="chk-box row-chk" data-id="${item.id}" ${isChecked ? 'checked' : ''}>
      <span class="tab-icon-dot"></span>
      <span class="row-title">${escapeHTML(item.title)}</span>
    </div>
  `;

  row.querySelector('.row-chk').addEventListener('click', e => {
    e.stopPropagation();
    if (e.target.checked) state.selectedIds.add(item.id);
    else state.selectedIds.delete(item.id);
    renderCollection();
  });

  row.addEventListener('mouseenter', () => {
    if (!state.lockedItemId) openNeonSideline(item);
  });

  row.addEventListener('click', () => {
    state.lockedItemId = state.lockedItemId === item.id ? null : item.id;
    renderCollection();
    openNeonSideline(item);
  });

  return row;
}

async function openNeonSideline(item) {
  state.activeItem = item;
  const host = getHostname(item.url);
  const status = getEffectiveRule(item);

  document.getElementById('neon-sideline').classList.remove('hidden');
  document.getElementById('side-domain').textContent = `${host} • ${status.toUpperCase()}`;
  document.getElementById('side-title').textContent = item.title;
  const urlEl = document.getElementById('side-url');
  urlEl.textContent = item.url;
  urlEl.href = item.url;

  const summaryEl = document.getElementById('side-summary');
  renderSidelineLinks(item.title, host);

  if (status === 'skip') {
    summaryEl.innerHTML = `<span style="color:var(--neon-red);">Skipped site (Title & URL only).</span> Click <strong>★ Useful Page</strong> above to extract this page.`;
    return;
  }

  let scraped = state.scrapeCache.get(item.id);
  if (!scraped && item.type === 'TAB' && typeof item.rawId === 'number') {
    scraped = await scrapeTab(item.rawId);
    if (scraped) state.scrapeCache.set(item.id, scraped);
  }

  if (!scraped || (!scraped.description && (!scraped.paragraphs || !scraped.paragraphs.length))) {
    summaryEl.innerHTML = `<strong>${escapeHTML(item.title)}</strong><br><span style="color:var(--fg-muted);">Ready for instant lookup or reminder below.</span>`;
    return;
  }

  const lines = [];
  if (scraped.description) lines.push(escapeHTML(scraped.description));
  for (const p of (scraped.paragraphs || []).slice(0, 2)) lines.push(escapeHTML(p));
  summaryEl.innerHTML = lines.join('<br><br>');
}

async function scrapeTab(tabId) {
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const description = document.querySelector('meta[name="description"]')?.content || document.querySelector('meta[property="og:description"]')?.content || '';
        const paragraphs = Array.from(document.querySelectorAll('article p, main p, p')).map(p => p.innerText.replace(/\s+/g, ' ').trim()).filter(t => t.length > 45).slice(0, 3);
        return { description, paragraphs };
      }
    });
    return res && res[0] ? res[0].result : null;
  } catch { return null; }
}

function renderSidelineLinks(title, host) {
  const box = document.getElementById('side-links');
  box.innerHTML = '';
  const clean = (title || '').replace(/[-|—•].*$/, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim() || host;
  const topic = clean.split(' ').slice(0, 5).join(' ');

  const items = [
    { label: 'Google Search', cls: 'chip-cyan', url: `https://www.google.com/search?q=${encodeURIComponent(topic)}` },
    { label: 'Wikipedia Entry', cls: 'chip-magenta', url: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(topic)}` },
    { label: 'More on ' + host, cls: 'chip-green', url: `https://www.google.com/search?q=${encodeURIComponent('site:' + host + ' ' + topic)}` }
  ];

  for (const it of items) {
    const a = document.createElement('a');
    a.className = `neon-link-chip ${it.cls}`;
    a.href = it.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.innerHTML = `<span>${escapeHTML(it.label)}</span><span>↗</span>`;
    box.appendChild(a);
  }
}

function getSelectedList() { return state.items.filter(i => state.selectedIds.has(i.id)); }

function formatTxt(list) {
  return list.map((it, idx) => `${idx + 1}. TITLE: ${it.title}\n   URL:   ${it.url}`).join('\n\n') + '\n';
}

function formatMd(list) {
  const d = new Date().toISOString().split('T')[0];
  return `# Saved Collection (${d})\n\n` + list.map(it => `- [${it.title}](${it.url})`).join('\n') + '\n';
}

async function removeBrowserItems(list) {
  if (state.source === 'TABS' && chrome?.tabs) {
    const ids = list.map(i => i.rawId).filter(id => typeof id === 'number');
    if (ids.length) await chrome.tabs.remove(ids);
  } else if (state.source === 'BOOKMARKS' && chrome?.bookmarks) {
    for (const it of list) if (it.rawId) await chrome.bookmarks.remove(String(it.rawId));
  } else if (state.source === 'READING' && chrome?.readingList) {
    for (const it of list) if (it.url) await chrome.readingList.removeEntry({ url: it.url });
  }
}

async function exportAndMaybeClose(fmt, closeAfter) {
  const sel = getSelectedList();
  if (!sel.length) return;
  const d = new Date().toISOString().split('T')[0];
  if (fmt === 'TXT') downloadBlob(formatTxt(sel), `saved_tabs_${d}.txt`, 'text/plain;charset=utf-8');
  else downloadBlob(formatMd(sel), `saved_notes_${d}.md`, 'text/markdown;charset=utf-8');
  if (closeAfter) { await removeBrowserItems(sel); await loadSource(state.source); }
}

async function handleStudioUpload(fileList) {
  if (!fileList || !fileList.length) return;
  const raw = [];
  for (const file of fileList) {
    const text = await file.text();
    const numRx = /\d+\.\s*TITLE:\s*(.*?)\r?\n\s*URL:\s*(\S+)/gi;
    let m;
    let found = false;
    while ((m = numRx.exec(text)) !== null) {
      found = true;
      raw.push({ title: m[1].trim(), url: m[2].trim(), file: file.name });
    }
    if (!found) {
      for (const rLine of text.split(/\r?\n/)) {
        const line = rLine.trim();
        if (!line) continue;
        const uMatch = line.match(/(https?:\/\/[^\s\)]+)/i);
        if (uMatch) {
          const url = uMatch[1];
          const title = line.replace(url, '').replace(/[\[\]#*\-]/g, '').trim() || url;
          raw.push({ title, url, file: file.name });
        }
      }
    }
  }

  state.uploadedRawEntries = raw;
  const groups = new Map();
  const unique = [];
  for (const entry of raw) {
    const key = normalizeUrl(entry.url) || normalizeTitle(entry.title).slice(0, 40);
    if (!groups.has(key)) { groups.set(key, [entry]); unique.push(entry); }
    else groups.get(key).push(entry);
  }

  state.deduplicatedEntries = unique;
  const dupGroups = Array.from(groups.values()).filter(g => g.length > 1);
  const dupCount = raw.length - unique.length;

  const statsEl = document.getElementById('studio-stats');
  statsEl.classList.remove('hidden');
  statsEl.innerHTML = `Scanned <strong>${raw.length}</strong> items • Found <strong style="color:var(--neon-red);">${dupCount} duplicates</strong> • <strong>${unique.length} unique</strong>`;

  document.getElementById('btn-confirm-dedup').disabled = false;
  document.getElementById('btn-dl-clean-txt').disabled = dupCount > 0;
  document.getElementById('btn-dl-clean-md').disabled = dupCount > 0;
  document.getElementById('btn-match-select').disabled = false;
  document.getElementById('btn-match-filter').disabled = false;
  document.getElementById('btn-match-highlight').disabled = false;
  computeBrowserMatches();

  const dupListEl = document.getElementById('studio-dup-list');
  if (!dupGroups.length) {
    dupListEl.innerHTML = `<span style="color:var(--neon-green);">✔ Zero duplicates detected.</span>`;
    document.getElementById('btn-dl-clean-txt').disabled = false;
    document.getElementById('btn-dl-clean-md').disabled = false;
  } else {
    dupListEl.innerHTML = dupGroups.map(g => `<div style="border-left:2px solid var(--neon-magenta); padding-left:6px;"><div style="color:#fff;">${escapeHTML(g[0].title)}</div><div style="color:var(--neon-yellow); font-size:9px;">Found ${g.length}x in ${escapeHTML(g.map(x => x.file).join(', '))}</div></div>`).join('');
  }
}

function computeBrowserMatches() {
  const mode = document.getElementById('match-mode').value;
  const urls = new Set(state.uploadedRawEntries.map(e => normalizeUrl(e.url)).filter(Boolean));
  const titles = new Set(state.uploadedRawEntries.map(e => normalizeTitle(e.title)).filter(Boolean));
  state.matchedIds.clear();
  for (const item of state.items) {
    const uHit = urls.has(normalizeUrl(item.url));
    const tHit = titles.has(normalizeTitle(item.title));
    if ((mode === 'both' && (uHit || tHit)) || (mode === 'url' && uHit) || (mode === 'title' && tHit)) state.matchedIds.add(item.id);
  }
  document.getElementById('match-summary').innerHTML = `Matched <strong style="color:var(--neon-green);">${state.matchedIds.size}</strong> items in your current list.`;
}

function formatICSDate(date) { return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function bindEvents() {
  document.getElementById('btn-page-collection').addEventListener('click', () => switchPage('COLLECTION'));
  document.getElementById('btn-page-studio').addEventListener('click', () => switchPage('STUDIO'));
  document.getElementById('btn-view-mode').addEventListener('click', e => {
    state.viewMode = state.viewMode === 'GROUPED' ? 'FLAT' : 'GROUPED';
    e.currentTarget.textContent = state.viewMode === 'GROUPED' ? 'By Website' : 'Flat List';
    renderCollection();
  });
  document.getElementById('btn-hide-skipped').addEventListener('click', () => {
    state.settings.hide_skipped = !state.settings.hide_skipped;
    saveSettings(); renderCollection();
  });

  const srcMap = [['src-tabs', 'TABS'], ['src-bookmarks', 'BOOKMARKS'], ['src-reading', 'READING']];
  for (const [id, src] of srcMap) {
    document.getElementById(id).addEventListener('click', () => {
      for (const [oid] of srcMap) document.getElementById(oid).classList.toggle('active-pill', oid === id);
      loadSource(src);
    });
  }

  document.getElementById('search-box').addEventListener('input', e => { state.searchQuery = e.target.value; renderCollection(); });
  document.getElementById('chk-select-all').addEventListener('change', e => {
    for (const item of getVisibleItems()) {
      if (e.target.checked) state.selectedIds.add(item.id);
      else state.selectedIds.delete(item.id);
    }
    renderCollection();
  });

  document.getElementById('btn-save-close').addEventListener('click', () => exportAndMaybeClose('TXT', true));
  document.getElementById('btn-save-txt').addEventListener('click', () => exportAndMaybeClose('TXT', false));
  document.getElementById('btn-save-md').addEventListener('click', () => exportAndMaybeClose('MD', false));
  document.getElementById('btn-remove-only').addEventListener('click', async () => {
    const sel = getSelectedList();
    if (!sel.length) return;
    await removeBrowserItems(sel); await loadSource(state.source);
  });

  document.getElementById('btn-close-sideline').addEventListener('click', () => {
    state.lockedItemId = null;
    document.getElementById('neon-sideline').classList.add('hidden');
    renderCollection();
  });

  document.getElementById('collection-list').addEventListener('click', e => {
    const colBtn = e.target.closest('button[data-action="collapse"]');
    if (colBtn) {
      const h = colBtn.dataset.host;
      if (state.collapsedHosts.has(h)) state.collapsedHosts.delete(h);
      else state.collapsedHosts.add(h);
      renderCollection(); return;
    }
    const hChk = e.target.closest('.host-chk');
    if (hChk) {
      const h = hChk.dataset.host;
      for (const it of getVisibleItems().filter(x => getHostname(x.url) === h)) {
        if (hChk.checked) state.selectedIds.add(it.id);
        else state.selectedIds.delete(it.id);
      }
      renderCollection(); return;
    }
    const actBtn = e.target.closest('button[data-action]');
    if (!actBtn) return;
    const { action, host } = actBtn.dataset;
    if (action === 'host-useful') { state.settings.domain_preferences[host] = { status: 'informative' }; saveSettings(); renderCollection(); }
    else if (action === 'host-skip') { state.settings.domain_preferences[host] = { status: 'skip' }; saveSettings(); renderCollection(); }
  });

  document.getElementById('btn-page-useful').addEventListener('click', () => {
    if (!state.activeItem) return;
    state.settings.page_overrides[normalizeUrl(state.activeItem.url)] = { status: 'informative' };
    saveSettings(); openNeonSideline(state.activeItem); renderCollection();
  });
  document.getElementById('btn-page-skip').addEventListener('click', () => {
    if (!state.activeItem) return;
    state.settings.page_overrides[normalizeUrl(state.activeItem.url)] = { status: 'skip' };
    saveSettings(); openNeonSideline(state.activeItem); renderCollection();
  });

  document.getElementById('btn-cal-ics').addEventListener('click', () => {
    if (!state.activeItem) return;
    const start = new Date(Date.now() + 3600000);
    const end = new Date(start.getTime() + 45 * 60000);
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tab & Reading Studio//EN', 'BEGIN:VEVENT', `UID:studio-${Date.now()}@local`, `DTSTAMP:${formatICSDate(new Date())}`, `DTSTART:${formatICSDate(start)}`, `DTEND:${formatICSDate(end)}`, 'DURATION:PT45M', `SUMMARY:Read: ${state.activeItem.title.replace(/[,;\\]/g, ' ')}`, `DESCRIPTION:Source: ${state.activeItem.url}`, `URL:${state.activeItem.url}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    downloadBlob(ics, `reminder-${getHostname(state.activeItem.url)}.ics`, 'text/calendar;charset=utf-8');
  });
  document.getElementById('btn-cal-google').addEventListener('click', () => {
    if (!state.activeItem) return;
    const start = new Date(Date.now() + 3600000);
    const end = new Date(start.getTime() + 45 * 60000);
    window.open(`https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent('Read: ' + state.activeItem.title)}&dates=${formatICSDate(start)}/${formatICSDate(end)}&details=${encodeURIComponent(state.activeItem.url)}`, '_blank', 'noopener');
  });
  document.getElementById('btn-cal-outlook').addEventListener('click', () => {
    if (!state.activeItem) return;
    const start = new Date(Date.now() + 3600000);
    const end = new Date(start.getTime() + 45 * 60000);
    window.open(`https://outlook.live.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent&subject=${encodeURIComponent('Read: ' + state.activeItem.title)}&startdt=${encodeURIComponent(start.toISOString())}&enddt=${encodeURIComponent(end.toISOString())}&body=${encodeURIComponent(state.activeItem.url)}`, '_blank', 'noopener');
  });
  document.getElementById('btn-cal-yahoo').addEventListener('click', () => {
    if (!state.activeItem) return;
    const start = new Date(Date.now() + 3600000);
    window.open(`https://calendar.yahoo.com/?v=60&title=${encodeURIComponent('Read: ' + state.activeItem.title)}&st=${formatICSDate(start)}&dur=0045&desc=${encodeURIComponent(state.activeItem.url)}`, '_blank', 'noopener');
  });

  const dropZone = document.getElementById('studio-drop-zone');
  const fileIn = document.getElementById('studio-file-input');
  dropZone.addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', e => handleStudioUpload(e.target.files));
  dropZone.addEventListener('dragover', e => e.preventDefault());
  dropZone.addEventListener('drop', e => { e.preventDefault(); handleStudioUpload(e.dataTransfer.files); });

  document.getElementById('btn-confirm-dedup').addEventListener('click', () => {
    document.getElementById('btn-dl-clean-txt').disabled = false;
    document.getElementById('btn-dl-clean-md').disabled = false;
    document.getElementById('studio-dup-list').innerHTML = `<span style="color:var(--neon-green);">✔ Duplicates removed. Ready to download clean .TXT or .MD above.</span>`;
  });
  document.getElementById('btn-dl-clean-txt').addEventListener('click', () => downloadBlob(formatTxt(state.deduplicatedEntries), `clean_list.txt`, 'text/plain;charset=utf-8'));
  document.getElementById('btn-dl-clean-md').addEventListener('click', () => downloadBlob(formatMd(state.deduplicatedEntries), `clean_notes.md`, 'text/markdown;charset=utf-8'));
  document.getElementById('match-mode').addEventListener('change', computeBrowserMatches);
  document.getElementById('btn-match-select').addEventListener('click', () => {
    computeBrowserMatches();
    for (const id of state.matchedIds) state.selectedIds.add(id);
    switchPage('COLLECTION'); renderCollection();
  });
  document.getElementById('btn-match-filter').addEventListener('click', () => {
    computeBrowserMatches(); state.filterOnlyMatches = true;
    for (const id of state.matchedIds) state.selectedIds.add(id);
    switchPage('COLLECTION'); renderCollection();
  });
  document.getElementById('btn-match-highlight').addEventListener('click', () => {
    computeBrowserMatches(); state.highlightMatches = true;
    switchPage('COLLECTION'); renderCollection();
  });
}

function escapeHTML(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
