const {
  getHostname,
  normalizeUrl,
  normalizeTitle,
  migrateSettings,
  formatICSDate,
  buildICS,
  escapeHTML,
  formatTxt,
  formatMd,
  parseSavedContent,
  toOriginPattern,
  collectNeededOrigins,
  createRequestGuard,
  computeCalWindow,
  buildGoogleCalUrl,
  buildOutlookCalUrl,
  buildYahooCalUrl,
  togglePageDocInclude,
  matchesSearchQuery,
  countWords,
  isCurrentWindowActive,
  pruneRestoredSelection
} = SCHLib;

const STORAGE_KEY = 'sch_studio_registry_v4';

const state = {
  activePage: 'COLLECTION',
  source: 'TABS',
  viewMode: 'GROUPED',
  includeDocSummaries: true,
  pageDocIncludes: {},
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
  heldOrigins: new Set(),
  exportInFlight: false,
  pendingPermChecked: false,
  uploadedRawEntries: [],
  deduplicatedEntries: [],
  settings: {
    schema_version: 2,
    domain_preferences: {},
    page_overrides: {},
    hide_skipped: false,
    include_doc_summaries: true,
    page_doc_includes: {}
  }
};

const SESSION_KEY = 'sch_ui_session_v1';
const sidelineGuard = createRequestGuard();
const loadSourceGuard = createRequestGuard();

async function saveSessionState() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) return;
  try {
    await chrome.storage.session.set({
      [SESSION_KEY]: { activePage: state.activePage, source: state.source, searchQuery: state.searchQuery, viewMode: state.viewMode, filterOnlyMatches: state.filterOnlyMatches, highlightMatches: state.highlightMatches }
    });
  } catch (e) { console.warn('[sch] session:save', e); }
}

async function loadSessionState() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) return 'TABS';
  try {
    const res = await chrome.storage.session.get([SESSION_KEY]);
    const s = res && res[SESSION_KEY];
    if (!s || typeof s !== 'object') return 'TABS';
    if (typeof s.searchQuery === 'string') { state.searchQuery = s.searchQuery; const sb = document.getElementById('search-box'); if (sb) sb.value = s.searchQuery; }
    if (s.viewMode === 'FLAT' || s.viewMode === 'GROUPED') { state.viewMode = s.viewMode; const vb = document.getElementById('btn-view-mode'); if (vb) vb.textContent = state.viewMode === 'GROUPED' ? 'By Website' : 'Flat List'; }
    state.highlightMatches = Boolean(s.highlightMatches);
    if (s.activePage === 'STUDIO' || s.activePage === 'COLLECTION') switchPage(s.activePage);
    const src = (s.source === 'BOOKMARKS' || s.source === 'READING') ? s.source : 'TABS';
    const srcMap = [['src-tabs', 'TABS'], ['src-bookmarks', 'BOOKMARKS'], ['src-reading', 'READING']];
    for (const [id, code] of srcMap) document.getElementById(id)?.classList.toggle('active-pill', code === src);
    return src;
  } catch (e) { console.warn('[sch] session:load', e); return 'TABS'; }
}

async function getCurrentWindowId() {
  if (chrome?.windows?.getCurrent) {
    try { const w = await chrome.windows.getCurrent(); if (w && typeof w.id === 'number') return w.id; } catch (_) {}
  }
  if (chrome?.tabs?.query) {
    try { const act = await chrome.tabs.query({ active: true, currentWindow: true }); if (act && act[0] && typeof act[0].windowId === 'number') return act[0].windowId; } catch (_) {}
  }
  return null;
}

function clearPendingPermMarker() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session && typeof chrome.storage.session.remove === 'function') {
    try {
      const rp = chrome.storage.session.remove('sch_pending_perm');
      if (rp && typeof rp.catch === 'function') rp.catch(e => console.warn('[sch] pendingPerm:remove', e));
    } catch (e) { console.warn('[sch] pendingPerm:remove', e); }
  }
}

async function restorePendingPermSelection(reqTok, src) {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session || typeof chrome.storage.session.get !== 'function') return;
  let marker = null;
  try {
    const res = await chrome.storage.session.get('sch_pending_perm');
    marker = res && res.sch_pending_perm ? res.sch_pending_perm : null;
  } catch (e) { console.warn('[sch] pendingPerm:get', e); return; }
  if (!marker) return;
  clearPendingPermMarker();
  if (!loadSourceGuard.isCurrent(reqTok, src)) return;
  const restored = pruneRestoredSelection(marker.ids, state.items, state.source, marker.source, marker.ts, Date.now(), 120000);
  if (restored.length) { state.selectedIds = new Set(restored); renderCollection(); }
}

function requestOriginsSync(candidates) {
  const origins = collectNeededOrigins(candidates, state.heldOrigins);
  if (!origins.length || typeof chrome === 'undefined' || !chrome.permissions || typeof chrome.permissions.request !== 'function') return Promise.resolve(false);
  if (chrome.storage && chrome.storage.session && typeof chrome.storage.session.set === 'function') {
    try {
      const sp = chrome.storage.session.set({ sch_pending_perm: { ts: Date.now(), source: state.source, ids: [...state.selectedIds].slice(0, 2000) } });
      if (sp && typeof sp.catch === 'function') sp.catch(e => console.warn('[sch] pendingPerm:set', e));
    } catch (e) { console.warn('[sch] pendingPerm:set', e); }
  }
  try {
    return chrome.permissions.request({ origins }).then(granted => {
      clearPendingPermMarker();
      if (granted) for (const o of origins) state.heldOrigins.add(o);
      return Boolean(granted);
    }).catch(e => { clearPendingPermMarker(); console.warn('[sch] permissions:request', e); return false; });
  } catch (e) { clearPendingPermMarker(); console.warn('[sch] permissions:request-sync', e); return Promise.resolve(false); }
}

document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  bindEvents();
  const initialSrc = await loadSessionState();
  await loadSource(initialSrc);
});

async function loadSettings() {
  const REG_KEY = 'sch_studio_registry_v4';
  const BACKUP_KEY = 'sch_studio_registry_v4_backup_pre_v2';

  let lsObj = null;
  let localHasBackup = false;
  try {
    if (typeof localStorage !== 'undefined') {
      localHasBackup = localStorage.getItem(BACKUP_KEY) !== null;
      const raw = localStorage.getItem(REG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) lsObj = parsed;
      }
    }
  } catch (e) {
    console.warn('[sch] loadSettings:localStorage.get', e);
  }

  let chromeObj = null;
  let chromeHasBackup = false;
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    try {
      const res = await chrome.storage.local.get([REG_KEY, BACKUP_KEY]);
      if (res && res[BACKUP_KEY] !== undefined) chromeHasBackup = true;
      if (res && res[REG_KEY] && typeof res[REG_KEY] === 'object' && !Array.isArray(res[REG_KEY])) {
        chromeObj = res[REG_KEY];
      }
    } catch (e) {
      console.warn('[sch] loadSettings:chrome.storage.get', e);
    }
  }

  if (!lsObj && !chromeObj) {
    const fresh = migrateSettings(state.settings);
    state.settings = fresh.settings;
    await saveSettings();
    return state.settings;
  }

  let mergedOld;
  if (lsObj && chromeObj) {
    mergedOld = Object.assign({}, lsObj, chromeObj);
    if (lsObj.domain_preferences || chromeObj.domain_preferences) {
      mergedOld.domain_preferences = Object.assign({}, lsObj.domain_preferences || {}, chromeObj.domain_preferences || {});
    }
    if (lsObj.page_overrides || chromeObj.page_overrides) {
      mergedOld.page_overrides = Object.assign({}, lsObj.page_overrides || {}, chromeObj.page_overrides || {});
    }
  } else {
    mergedOld = lsObj || chromeObj;
  }

  const mig = migrateSettings(mergedOld);
  if (mig.changed || mergedOld.schema_version !== 2) {
    const snapshot = JSON.parse(JSON.stringify(mergedOld));
    if (!localHasBackup && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(BACKUP_KEY, JSON.stringify(snapshot));
      } catch (e) {
        console.warn('[sch] loadSettings:backup-local', e);
        state.settings = Object.assign({}, state.settings, snapshot);
        if (!('schema_version' in snapshot)) delete state.settings.schema_version;
        applyTopUI();
        return state.settings;
      }
    }
    if (!chromeHasBackup && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        await chrome.storage.local.set({ [BACKUP_KEY]: snapshot });
      } catch (e) {
        console.warn('[sch] loadSettings:backup-chrome', e);
        state.settings = Object.assign({}, state.settings, snapshot);
        if (!('schema_version' in snapshot)) delete state.settings.schema_version;
        applyTopUI();
        return state.settings;
      }
    }
    state.settings = Object.assign({}, state.settings, mig.settings);
    delete state.settings.director_endpoint; delete state.settings.vector_endpoint;
    await saveSettings();
    return state.settings;
  }

  state.settings = Object.assign({}, state.settings, mig.settings);
  delete state.settings.director_endpoint; delete state.settings.vector_endpoint;
  applyTopUI();
  return state.settings;
}

async function saveSettings() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    }
  } catch (e) {
    console.warn('[sch] saveSettings:localStorage.set', e);
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [STORAGE_KEY]: state.settings });
    }
  } catch (e) {
    console.warn('[sch] saveSettings:chrome.storage.set', e);
  }
  applyTopUI();
}

function applyTopUI() {
  state.includeDocSummaries = state.settings.include_doc_summaries !== false;
  state.pageDocIncludes = state.settings.page_doc_includes || {};
  const hideBtn = document.getElementById('btn-hide-skipped');
  if (hideBtn) hideBtn.classList.toggle('active-red', Boolean(state.settings.hide_skipped));
  const docToggleBtn = document.getElementById('btn-toggle-doc-summary');
  if (docToggleBtn) {
    docToggleBtn.classList.toggle('active-green', state.includeDocSummaries);
    docToggleBtn.textContent = state.includeDocSummaries ? '+ Doc Summaries: ON' : '+ Doc Summaries: OFF';
  }
}

function getEffectiveRule(item) {
  const u = normalizeUrl(item.url);
  if (state.settings.page_overrides[u]) return { status: state.settings.page_overrides[u].status, scope: 'PAGE' };
  const h = getHostname(item.url);
  if (state.settings.domain_preferences[h]) return { status: state.settings.domain_preferences[h].status, scope: 'SITE' };
  return { status: 'unrated', scope: 'FIRST_RUN' };
}

function shouldIncludeSummaryInDoc(item) {
  const u = normalizeUrl(item.url);
  const map = state.settings.page_doc_includes || {};
  if (Object.prototype.hasOwnProperty.call(map, u)) return Boolean(map[u]);
  if (getEffectiveRule(item).status === 'skip') return false;
  return state.settings.include_doc_summaries !== false;
}

function getCalWindow() {
  const raw = document.getElementById('cal-offset')?.value;
  return computeCalWindow(Number(raw || 60));
}

function switchPage(pageName) {
  cancelConfirmBar();
  sidelineGuard.invalidate();
  state.activePage = pageName;
  document.getElementById('page-collection').classList.toggle('hidden', pageName !== 'COLLECTION');
  document.getElementById('page-studio').classList.toggle('hidden', pageName !== 'STUDIO');
  document.getElementById('btn-page-collection').classList.toggle('active-page', pageName === 'COLLECTION');
  document.getElementById('btn-page-studio').classList.toggle('active-page', pageName === 'STUDIO');
}

async function loadSource(src) {
  const reqTok = loadSourceGuard.next(src);
  cancelConfirmBar();
  sidelineGuard.invalidate();
  state.source = src;
  state.selectedIds.clear();
  state.filterOnlyMatches = false;
  state.items = [];

  if (src === 'TABS' && chrome?.tabs) {
    const curWinId = await getCurrentWindowId();
    if (!loadSourceGuard.isCurrent(reqTok, src)) return;
    let tabs = await chrome.tabs.query({ currentWindow: true });
    if (!loadSourceGuard.isCurrent(reqTok, src)) return;
    if (!tabs.some(t => t.url && /^https?:\/\//i.test(t.url))) {
      tabs = await chrome.tabs.query({});
      if (!loadSourceGuard.isCurrent(reqTok, src)) return;
    }
    state.items = tabs.filter(t => t.url && /^https?:\/\//i.test(t.url)).map(t => ({
      id: 'tab-' + t.id, rawId: t.id, title: t.title || t.url, url: t.url, type: 'TAB', active: isCurrentWindowActive(t, curWinId)
    }));
    if (chrome?.permissions?.contains) {
      for (const pat of collectNeededOrigins(state.items, [])) {
        try {
          const has = await chrome.permissions.contains({ origins: [pat] });
          if (!loadSourceGuard.isCurrent(reqTok, src)) return;
          if (has) state.heldOrigins.add(pat);
        } catch (e) { console.warn('[sch] permissions:contains', e); }
      }
    }
  } else if (src === 'BOOKMARKS' && chrome?.bookmarks) {
    const tree = await chrome.bookmarks.getTree();
    if (!loadSourceGuard.isCurrent(reqTok, src)) return;
    const walk = nodes => {
      for (const n of nodes) {
        if (n.url && /^https?:\/\//i.test(n.url)) state.items.push({ id: 'bm-' + n.id, rawId: n.id, title: n.title || n.url, url: n.url, type: 'BOOKMARK', active: false });
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
  } else if (src === 'READING' && chrome?.readingList) {
    const list = await chrome.readingList.query({});
    if (!loadSourceGuard.isCurrent(reqTok, src)) return;
    state.items = list.map((e, i) => ({ id: 'rl-' + i, rawId: e.url, title: e.title || e.url, url: e.url, type: 'READING', active: false }));
  }
  if (!loadSourceGuard.isCurrent(reqTok, src)) return;
  renderCollection();
  if (!state.pendingPermChecked) {
    state.pendingPermChecked = true;
    await restorePendingPermSelection(reqTok, src);
  }
}

function getVisibleItems() {
  const q = state.searchQuery.trim().toLowerCase();
  const seenSigs = new Set();
  const out = [];
  for (const item of state.items) {
    const sig = (normalizeUrl(item.url) || Symbol());
    if (seenSigs.has(sig)) continue;
    seenSigs.add(sig);

    const rule = getEffectiveRule(item);
    if (state.settings.hide_skipped && rule.status === 'skip') continue;
    if (state.filterOnlyMatches && !state.matchedIds.has(item.id)) continue;
    if (q && !matchesSearchQuery(item, q)) continue;
    out.push(item);
  }
  return out;
}

function renderCollection() {
  const listEl = document.getElementById('collection-list');
  listEl.innerHTML = '';

  const visible = getVisibleItems();
  const byHost = new Map();
  for (const item of visible) {
    const h = getHostname(item.url);
    if (!byHost.has(h)) byHost.set(h, []);
    byHost.get(h).push(item);
  }

  document.getElementById('stat-hosts').textContent = `${byHost.size} sites`;
  document.getElementById('stat-items').textContent = `${visible.length} pages`;
  const visibleIds = new Set(visible.map(i => i.id)), seenAllUrls = new Set();
  let hiddenSelected = 0;
  for (const item of state.items) {
    const nu = normalizeUrl(item.url);
    if (seenAllUrls.has(nu)) continue;
    seenAllUrls.add(nu);
    if (state.selectedIds.has(item.id) && !visibleIds.has(item.id)) hiddenSelected++;
  }
  const visibleSelected = visible.filter(i => state.selectedIds.has(i.id)).length;
  document.getElementById('selected-counter').textContent = visibleSelected + ' selected (' + hiddenSelected + ' hidden)';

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

  for (const [host, group] of byHost.entries()) {
    const siteStatus = state.settings.domain_preferences[host]?.status || 'unrated';
    const isCollapsed = state.collapsedHosts.has(host);
    const allChecked = group.length > 0 && group.every(i => state.selectedIds.has(i.id));

    const groupEl = document.createElement('div');
    groupEl.className = `site-group ${siteStatus === 'skip' ? 'site-skipped' : ''}`;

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
        <button class="micro-toggle" data-action="host-ics" data-host="${escapeHTML(host)}" title="Export domain study block">.ICS</button>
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
  const rule = getEffectiveRule(item);
  const isChecked = state.selectedIds.has(item.id);
  const isLocked = state.lockedItemId === item.id;
  const isMatched = state.highlightMatches && state.matchedIds.has(item.id);
  const hasDocTag = shouldIncludeSummaryInDoc(item);

  const row = document.createElement('div');
  row.className = `web-row ${isLocked ? 'locked-row' : ''} ${rule.status === 'skip' ? 'row-skipped' : ''} ${isMatched ? 'matched-item' : ''}`;
  row.innerHTML = `
    <div class="row-left">
      <input type="checkbox" class="chk-box row-chk" data-id="${item.id}" ${isChecked ? 'checked' : ''}>
      <span class="tab-icon-dot"></span>
      <span class="row-title">${escapeHTML(item.title)}</span>
      ${hasDocTag ? '<span class="has-doc-badge">+DOC</span>' : ''}
    </div>
  `;

  row.querySelector('.row-chk').addEventListener('click', e => {
    e.stopPropagation();
    cancelConfirmBar();
    if (e.target.checked) state.selectedIds.add(item.id);
    else state.selectedIds.delete(item.id);
    renderCollection();
  });

  row.addEventListener('mouseenter', () => {
    if (!state.lockedItemId) openNeonSideline(item);
  });

  row.addEventListener('click', async () => {
    const permP = item.type === 'TAB' ? requestOriginsSync([item]) : Promise.resolve(false);
    const ctxKey = state.activePage + ':' + state.source + ':' + item.id;
    const clickTok = sidelineGuard.next(ctxKey);
    state.activeItem = item;
    state.lockedItemId = state.lockedItemId === item.id ? null : item.id;
    renderCollection();
    await permP;
    if (!sidelineGuard.isCurrent(clickTok, state.activePage + ':' + state.source + ':' + (state.activeItem && state.activeItem.id))) return;
    openNeonSideline(item, clickTok);
  });

  return row;
}

async function openNeonSideline(item, preToken) {
  state.activeItem = item;
  const host = getHostname(item.url);
  const rule = getEffectiveRule(item);
  const inDoc = shouldIncludeSummaryInDoc(item);

  document.getElementById('neon-sideline').classList.remove('hidden');
  const statusLabel = rule.status === 'skip' ? 'SKIP' : (rule.status === 'informative' ? 'USEFUL' : 'UNRATED');
  const statusColor = rule.status === 'skip' ? 'var(--neon-red)' : (rule.status === 'informative' ? 'var(--neon-green)' : 'var(--fg-muted)');
  document.getElementById('side-domain').textContent = host + ' • ' + statusLabel;
  document.getElementById('side-domain').style.color = statusColor;
  const pageOv = state.settings.page_overrides[normalizeUrl(item.url)]?.status || null;
  document.getElementById('btn-page-useful').classList.toggle('useful-on', pageOv === 'informative');
  document.getElementById('btn-page-skip').classList.toggle('skip-on', pageOv === 'skip');
  document.getElementById('side-title').textContent = item.title;

  const urlEl = document.getElementById('side-url');
  urlEl.textContent = item.url;
  urlEl.href = item.url;

  const inDocBtn = document.getElementById('btn-include-in-doc');
  inDocBtn.className = `micro-toggle ${inDoc ? 'active-saved' : ''}`;
  inDocBtn.textContent = inDoc ? '✔ In Doc' : '+ In Doc';

  const summaryEl = document.getElementById('side-summary');
  const wordsEl = document.getElementById('side-words');
  renderSidelineLinks(item.title, host);

  if (rule.status === 'skip' && !(state.settings.page_doc_includes && state.settings.page_doc_includes[normalizeUrl(item.url)])) {
    summaryEl.className = 'sideline-summary skipped-box';
    summaryEl.innerHTML = `Skipped domain (Title &amp; URL only). Click <strong>✔ In Doc</strong> to force extract and include in exported documents.`;
    wordsEl.textContent = 'SKIPPED';
    wordsEl.style.color = 'var(--neon-red)';
    return;
  }

  summaryEl.className = 'sideline-summary';
  wordsEl.style.color = 'var(--neon-green)';
  summaryEl.textContent = 'Extracting page context...';

  const ctxKey = state.activePage + ':' + state.source + ':' + item.id;
  const reqTok = preToken || sidelineGuard.next(ctxKey);
  let scraped = state.scrapeCache.get(item.id);
  if (!scraped && item.type === 'TAB' && typeof item.rawId === 'number') {
    scraped = await scrapeTab(item.rawId);
    if (scraped && scraped.scraped) state.scrapeCache.set(item.id, scraped);
  }
  if (!sidelineGuard.isCurrent(reqTok, state.activePage + ':' + state.source + ':' + (state.activeItem && state.activeItem.id))) return;

  if (scraped && scraped.denied) {
    summaryEl.className = 'sideline-summary skipped-box';
    wordsEl.textContent = 'NOT SCRAPED';
    wordsEl.style.color = 'var(--neon-red)';
    summaryEl.textContent = 'Not scraped: ' + (scraped.reason || 'Host permission not granted.');
    return;
  }

  if (!scraped || (!scraped.description && (!scraped.paragraphs || !scraped.paragraphs.length))) {
    wordsEl.textContent = 'META';
    summaryEl.innerHTML = '<strong>' + escapeHTML(item.title) + '</strong><br><span style="color:var(--fg-muted);">Address: ' + escapeHTML(item.url) + '</span>';
    return;
  }

  wordsEl.textContent = (scraped.wordCount || 0) + ' words';
  const lines = [];
  if (scraped.description) lines.push('<strong>Overview:</strong> ' + escapeHTML(scraped.description));
  for (const p of (scraped.paragraphs || []).slice(0, 3)) lines.push(escapeHTML(p));
  summaryEl.innerHTML = lines.join('<br><br>');
}

async function scrapeTab(tabId) {
  try {
    let tabInfo = null;
    if (chrome?.tabs?.get) { try { tabInfo = await chrome.tabs.get(tabId); } catch (_) {} }
    if (!tabInfo && chrome?.tabs?.query) {
      const all = await chrome.tabs.query({});
      tabInfo = all.find(t => t.id === tabId) || null;
    }
    const curWinId = await getCurrentWindowId();
    if (tabInfo && !isCurrentWindowActive(tabInfo, curWinId)) {
      const pat = toOriginPattern(tabInfo.url);
      if (!pat) return { scraped: false, denied: true, reason: 'Unsupported URL scheme.' };
      if (chrome?.permissions?.contains) {
        const hasPerm = await chrome.permissions.contains({ origins: [pat] });
        if (!hasPerm) return { scraped: false, denied: true, reason: 'Host permission not granted for ' + pat };
        state.heldOrigins.add(pat);
      }
    }
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const description = document.querySelector('meta[name="description"]')?.content || document.querySelector('meta[property="og:description"]')?.content || '';
        const paragraphs = Array.from(document.querySelectorAll('article p, main p, p')).map(p => p.innerText.replace(/\s+/g, ' ').trim()).filter(t => t.length > 40).slice(0, 4);
        const bodyTxt = document.body ? (document.body.innerText || '').trim() : '';
        const wordCount = bodyTxt ? bodyTxt.split(/\s+/).length : 0;
        return { description, paragraphs, wordCount };
      }
    });
    const out = res && res[0] ? res[0].result : null;
    return out ? Object.assign({ scraped: true, denied: false }, out) : { scraped: false, denied: true, reason: 'Empty script result.' };
  } catch (e) {
    return { scraped: false, denied: true, reason: 'Host permission not granted or page restricted.' };
  }
}

function renderSidelineLinks(title, host) {
  const box = document.getElementById('side-links');
  box.innerHTML = '';
  const clean = (title || '').replace(/[-|—•].*$/, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim() || host;
  const topic = clean.split(' ').slice(0, 5).join(' ');

  const items = [
    { label: '🔍 Google Web Search', url: `https://www.google.com/search?q=${encodeURIComponent(topic)}` },
    { label: '📖 Wikipedia Reference', url: `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(topic)}` },
    { label: '💬 Reddit Discussions', url: `https://www.google.com/search?q=${encodeURIComponent(topic + ' site:reddit.com')}` },
    { label: `🌐 Deep Search on ${host}`, url: `https://www.google.com/search?q=${encodeURIComponent('site:' + host + ' ' + topic)}` },
    { label: '🦆 DuckDuckGo Instant Answer', url: `https://duckduckgo.com/?q=${encodeURIComponent(topic)}` }
  ];

  for (const it of items) {
    const a = document.createElement('a');
    a.className = 'neon-link-chip';
    a.href = it.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.innerHTML = `<span>${escapeHTML(it.label)}</span><span>↗</span>`;
    box.appendChild(a);
  }
}

function getSelectedList() { return getVisibleItems().filter(i => state.selectedIds.has(i.id)); }
function getSourceLabel(src) { return src === 'BOOKMARKS' ? 'Bookmarks' : (src === 'READING' ? 'Reading List' : 'Tabs'); }
function openConfirmBar(message, onConfirm) {
  state.confirmAction = onConfirm;
  const bar = document.getElementById('confirm-bar'), msg = document.getElementById('confirm-msg');
  if (msg) msg.textContent = message;
  if (bar) bar.hidden = false;
  const rmBtn = document.getElementById('btn-remove-only'), scBtn = document.getElementById('btn-save-close');
  if (rmBtn) rmBtn.disabled = true;
  if (scBtn) scBtn.disabled = true;
}
function cancelConfirmBar() {
  state.confirmAction = null;
  const bar = document.getElementById('confirm-bar');
  if (bar) bar.hidden = true;
  const rmBtn = document.getElementById('btn-remove-only'), scBtn = document.getElementById('btn-save-close');
  if (rmBtn) rmBtn.disabled = false;
  if (scBtn) scBtn.disabled = false;
}

async function ensureScraped(item) {
  let scraped = state.scrapeCache.get(item.id);
  if (!scraped && item.type === 'TAB' && typeof item.rawId === 'number') {
    scraped = await scrapeTab(item.rawId);
    if (scraped && scraped.scraped) state.scrapeCache.set(item.id, scraped);
  }
  return scraped;
}

async function formatTxtWithContext(list) {
  const blocks = [];
  for (let idx = 0; idx < list.length; idx++) {
    const it = list[idx], rule = getEffectiveRule(it), incSummary = shouldIncludeSummaryInDoc(it);
    let block = (idx + 1) + '. TITLE: ' + it.title + '\n   URL:   ' + it.url + '\n   STATUS: ' + rule.status.toUpperCase();
    if (incSummary) {
      const scraped = await ensureScraped(it);
      if (scraped && scraped.denied) {
        block += '\n   SUMMARY: [Not scraped: ' + (scraped.reason || 'host permission not granted') + ']';
      } else if (scraped) {
        if (scraped.description) block += '\n   SUMMARY: ' + scraped.description;
        if (scraped.paragraphs && scraped.paragraphs.length > 0) block += '\n   CONTENT NOTES:\n   - ' + scraped.paragraphs.slice(0, 2).join('\n   - ');
      }
    }
    blocks.push(block);
  }
  return blocks.join('\n\n') + '\n';
}

async function formatMdWithContext(list) {
  const enriched = [];
  for (const it of list) {
    const entry = { title: it.title, url: it.url };
    if (shouldIncludeSummaryInDoc(it)) {
      const scraped = await ensureScraped(it);
      if (scraped && scraped.denied) {
        entry.overview = '[Not scraped: ' + (scraped.reason || 'host permission not granted') + ']';
      } else if (scraped) {
        if (scraped.description) entry.overview = scraped.description;
        if (scraped.paragraphs && scraped.paragraphs.length > 0) entry.keyNote = scraped.paragraphs[0];
      }
    }
    enriched.push(entry);
  }
  return formatMd(enriched);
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

async function exportAndMaybeClose(fmt, closeAfter, permPromise) {
  try {
    const sel = getSelectedList();
    if (!sel.length) return;
    if (permPromise) await permPromise;
    const d = new Date().toISOString().split('T')[0];
    if (fmt === 'TXT') downloadBlob(await formatTxtWithContext(sel), 'saved_tabs_dossier_' + d + '.txt', 'text/plain;charset=utf-8');
    else downloadBlob(await formatMdWithContext(sel), 'saved_notes_dossier_' + d + '.md', 'text/markdown;charset=utf-8');
    if (closeAfter) {
      const itemsToClose = [...sel], srcLabel = getSourceLabel(state.source);
      openConfirmBar('File saved? Close ' + itemsToClose.length + ' items now? (' + srcLabel + ')', async () => {
        await removeBrowserItems(itemsToClose);
        await loadSource(state.source);
      });
    }
  } catch (e) {
    console.warn('[sch] export', e);
  } finally {
    state.exportInFlight = false;
  }
}

async function handleStudioUpload(fileList) {
  if (!fileList || !fileList.length) return;
  const raw = [];
  for (const file of fileList) {
    const text = await file.text();
    for (const entry of parseSavedContent(text)) raw.push({ title: entry.title, url: entry.url, file: file.name });
  }

  state.uploadedRawEntries = raw;
  const groups = new Map();
  const unique = [];
  for (const entry of raw) {
    const sig = (normalizeUrl(entry.url) || Symbol());
    if (!groups.has(sig)) { groups.set(sig, [entry]); unique.push(entry); }
    else groups.get(sig).push(entry);
  }

  state.deduplicatedEntries = unique;
  const dupGroups = Array.from(groups.values()).filter(g => g.length > 1);
  const dupCount = raw.length - unique.length;

  const statsEl = document.getElementById('studio-stats');
  statsEl.classList.remove('hidden');
  statsEl.innerHTML = `Scanned <strong>${raw.length}</strong> items • Found <strong style="color:var(--neon-red);">${dupCount} duplicates</strong> • <strong style="color:var(--neon-green);">${unique.length} unique</strong>`;

  document.getElementById('btn-confirm-dedup').disabled = false;
  document.getElementById('btn-dl-clean-txt').disabled = dupCount > 0;
  document.getElementById('btn-dl-clean-md').disabled = dupCount > 0;
  document.getElementById('btn-match-select').disabled = false;
  document.getElementById('btn-match-filter').disabled = false;
  document.getElementById('btn-match-highlight').disabled = false;
  computeBrowserMatches();

  const dupListEl = document.getElementById('studio-dup-list');
  if (!dupGroups.length) {
    dupListEl.innerHTML = `<span style="color:var(--neon-green);">✔ Zero duplicate collisions detected.</span>`;
    document.getElementById('btn-dl-clean-txt').disabled = false;
    document.getElementById('btn-dl-clean-md').disabled = false;
  } else {
    dupListEl.innerHTML = dupGroups.map(g => `<div style="border-left:2px solid var(--neon-red); padding-left:6px;"><div style="color:#fff;">${escapeHTML(g[0].title)}</div><div style="color:var(--neon-red); font-size:9px;">Collided ${g.length}x across: ${escapeHTML(g.map(x => x.file).join(', '))}</div></div>`).join('');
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

async function runSemanticVectorSearch() {
  const q = document.getElementById('vector-query-input').value.trim();
  const out = document.getElementById('vector-results');
  if (!q) return;
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const scored = state.items.map(item => {
    const hay = `${item.title} ${item.url}`.toLowerCase();
    const hits = tokens.filter(t => hay.includes(t)).length;
    const score = tokens.length ? (hits / tokens.length) : 0;
    return { item, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);

  if (!scored.length) {
    out.innerHTML = `<span style="color:var(--neon-red);">No semantic matches found for "${escapeHTML(q)}".</span>`;
    return;
  }
  out.innerHTML = scored.slice(0, 4).map(s => `
    <div style="display:flex; justify-content:space-between; border-left:2px solid var(--neon-green); padding-left:6px; color:#fff;">
      <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHTML(s.item.title)}</span>
      <span style="color:var(--neon-green); flex-shrink:0;">${Math.round(s.score * 100)}%</span>
    </div>
  `).join('');
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function bindEvents() {
  document.getElementById('btn-page-collection').addEventListener('click', () => { switchPage('COLLECTION'); saveSessionState(); });
  document.getElementById('btn-page-studio').addEventListener('click', () => { switchPage('STUDIO'); saveSessionState(); });
  document.getElementById('btn-view-mode').addEventListener('click', e => { cancelConfirmBar(); state.viewMode = state.viewMode === 'GROUPED' ? 'FLAT' : 'GROUPED'; e.currentTarget.textContent = state.viewMode === 'GROUPED' ? 'By Website' : 'Flat List'; saveSessionState(); renderCollection(); });
  document.getElementById('btn-hide-skipped').addEventListener('click', () => { cancelConfirmBar(); state.settings.hide_skipped = !state.settings.hide_skipped; saveSettings(); renderCollection(); });
  document.getElementById('btn-toggle-doc-summary').addEventListener('click', () => { state.settings.include_doc_summaries = !(state.settings.include_doc_summaries !== false); applyTopUI(); saveSettings(); renderCollection(); });
  const srcMap = [['src-tabs', 'TABS'], ['src-bookmarks', 'BOOKMARKS'], ['src-reading', 'READING']];
  for (const [id, src] of srcMap) document.getElementById(id).addEventListener('click', () => { for (const [oid] of srcMap) document.getElementById(oid).classList.toggle('active-pill', oid === id); loadSource(src); saveSessionState(); });
  document.getElementById('search-box').addEventListener('input', e => { cancelConfirmBar(); state.searchQuery = e.target.value; saveSessionState(); renderCollection(); });
  document.getElementById('chk-select-all').addEventListener('change', e => { cancelConfirmBar(); for (const item of getVisibleItems()) { if (e.target.checked) state.selectedIds.add(item.id); else state.selectedIds.delete(item.id); } renderCollection(); });
  const syncExportClick = (fmt, closeAfter) => { if (state.exportInFlight) return; state.exportInFlight = true; try { const sel = getSelectedList().filter(it => it.type === 'TAB' && shouldIncludeSummaryInDoc(it)); const p = requestOriginsSync(sel); exportAndMaybeClose(fmt, closeAfter, p); } catch (e) { console.warn('[sch] exportClick', e); state.exportInFlight = false; } };
  document.getElementById('btn-save-close').addEventListener('click', () => syncExportClick('TXT', true));
  document.getElementById('btn-save-txt').addEventListener('click', () => syncExportClick('TXT', false));
  document.getElementById('btn-save-md').addEventListener('click', () => syncExportClick('MD', false));
  document.getElementById('btn-save-ics-batch').addEventListener('click', () => {
    const sel = getSelectedList(), list = sel.length ? sel : getVisibleItems().filter(i => getEffectiveRule(i).status !== 'skip');
    if (!list.length) return;
    const { start, end } = getCalWindow();
    downloadBlob(buildICS([{ uid: 'batch-' + Date.now() + '@harvester', start, end, summary: 'Focus Block (' + list.length + ' items)', description: list.map(i => i.title + ' - ' + i.url).join('\n'), url: list[0].url }]), 'batch-study-block.ics', 'text/calendar;charset=utf-8');
  });
  document.getElementById('btn-remove-only').addEventListener('click', () => {
    const sel = getSelectedList();
    if (!sel.length) return;
    const toRemove = [...sel], srcLabel = getSourceLabel(state.source);
    openConfirmBar('Remove ' + toRemove.length + ' selected ' + (toRemove.length === 1 ? 'item' : 'items') + ' from ' + srcLabel + '?', async () => { await removeBrowserItems(toRemove); await loadSource(state.source); });
  });
  document.getElementById('btn-confirm-yes').addEventListener('click', async () => { const fn = state.confirmAction; cancelConfirmBar(); if (fn) await fn(); });
  document.getElementById('btn-confirm-no').addEventListener('click', () => cancelConfirmBar());
  document.addEventListener('keydown', e => { const bar = document.getElementById('confirm-bar'); if (e.key === 'Escape' && bar && !bar.hidden) { e.preventDefault(); cancelConfirmBar(); } });
  document.getElementById('btn-close-sideline').addEventListener('click', () => { sidelineGuard.invalidate(); state.lockedItemId = null; document.getElementById('neon-sideline').classList.add('hidden'); renderCollection(); });
  document.getElementById('collection-list').addEventListener('click', e => {
    const colBtn = e.target.closest('button[data-action="collapse"]');
    if (colBtn) { const h = colBtn.dataset.host; if (state.collapsedHosts.has(h)) state.collapsedHosts.delete(h); else state.collapsedHosts.add(h); renderCollection(); return; }
    const hChk = e.target.closest('.host-chk');
    if (hChk) { cancelConfirmBar(); const h = hChk.dataset.host; for (const it of getVisibleItems().filter(x => getHostname(x.url) === h)) { if (hChk.checked) state.selectedIds.add(it.id); else state.selectedIds.delete(it.id); } renderCollection(); return; }
    const actBtn = e.target.closest('button[data-action]');
    if (!actBtn) return;
    const { action, host } = actBtn.dataset;
    if (action === 'host-useful') {
      cancelConfirmBar();
      if (state.settings.domain_preferences[host]?.status === 'informative') delete state.settings.domain_preferences[host];
      else state.settings.domain_preferences[host] = { status: 'informative' };
      saveSettings(); if (state.activeItem && getHostname(state.activeItem.url) === host) openNeonSideline(state.activeItem); renderCollection();
    } else if (action === 'host-skip') {
      cancelConfirmBar();
      if (state.settings.domain_preferences[host]?.status === 'skip') delete state.settings.domain_preferences[host];
      else state.settings.domain_preferences[host] = { status: 'skip' };
      saveSettings(); if (state.activeItem && getHostname(state.activeItem.url) === host) openNeonSideline(state.activeItem); renderCollection();
    } else if (action === 'host-ics') {
      const group = getVisibleItems().filter(x => getHostname(x.url) === host);
      if (!group.length) return;
      const { start, end } = getCalWindow();
      downloadBlob(buildICS([{ uid: 'host-' + Date.now() + '@harvester', start, end, summary: 'Focus: ' + host + ' (' + group.length + ' pages)', description: group.map(i => i.title + ' - ' + i.url).join('\n'), url: group[0].url }]), 'cluster-' + host + '.ics', 'text/calendar;charset=utf-8');
    }
  });
  document.getElementById('btn-page-useful').addEventListener('click', () => { if (!state.activeItem) return; cancelConfirmBar(); const u = normalizeUrl(state.activeItem.url); if (state.settings.page_overrides[u]?.status === 'informative') delete state.settings.page_overrides[u]; else state.settings.page_overrides[u] = { status: 'informative' }; saveSettings(); openNeonSideline(state.activeItem); renderCollection(); });
  document.getElementById('btn-page-skip').addEventListener('click', () => { if (!state.activeItem) return; cancelConfirmBar(); const u = normalizeUrl(state.activeItem.url); if (state.settings.page_overrides[u]?.status === 'skip') delete state.settings.page_overrides[u]; else state.settings.page_overrides[u] = { status: 'skip' }; saveSettings(); openNeonSideline(state.activeItem); renderCollection(); });
  document.getElementById('btn-include-in-doc').addEventListener('click', async () => { if (!state.activeItem) return; const targetItem = state.activeItem; const p = targetItem.type === 'TAB' ? requestOriginsSync([targetItem]) : Promise.resolve(false); const clickTok = sidelineGuard.next(state.activePage + ':' + state.source + ':' + targetItem.id); state.settings.page_doc_includes = togglePageDocInclude(state.settings.page_doc_includes, targetItem.url, shouldIncludeSummaryInDoc(targetItem), 1000); saveSettings(); renderCollection(); await p; if (!sidelineGuard.isCurrent(clickTok, state.activePage + ':' + state.source + ':' + (state.activeItem && state.activeItem.id))) return; openNeonSideline(targetItem, clickTok); });
  document.getElementById('btn-cal-ics').addEventListener('click', () => { if (!state.activeItem) return; const { start, end } = getCalWindow(); downloadBlob(buildICS([{ start, end, summary: 'Read: ' + state.activeItem.title, description: 'Source: ' + state.activeItem.url, url: state.activeItem.url }]), 'reminder-' + getHostname(state.activeItem.url) + '.ics', 'text/calendar;charset=utf-8'); });
  document.getElementById('btn-cal-google').addEventListener('click', () => { if (!state.activeItem) return; const { start, end } = getCalWindow(); window.open(buildGoogleCalUrl({ title: state.activeItem.title, url: state.activeItem.url, start, end }), '_blank', 'noopener'); });
  document.getElementById('btn-cal-outlook').addEventListener('click', () => { if (!state.activeItem) return; const { start, end } = getCalWindow(); window.open(buildOutlookCalUrl({ title: state.activeItem.title, url: state.activeItem.url, start, end }), '_blank', 'noopener'); });
  document.getElementById('btn-cal-yahoo').addEventListener('click', () => { if (!state.activeItem) return; const { start, end } = getCalWindow(); window.open(buildYahooCalUrl({ title: state.activeItem.title, url: state.activeItem.url, start, end }), '_blank', 'noopener'); });

  const dropZone = document.getElementById('studio-drop-zone');
  const fileIn = document.getElementById('studio-file-input');
  dropZone.addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', e => handleStudioUpload(e.target.files));
  dropZone.addEventListener('dragover', e => e.preventDefault());
  dropZone.addEventListener('drop', e => { e.preventDefault(); handleStudioUpload(e.dataTransfer.files); });

  document.getElementById('btn-confirm-dedup').addEventListener('click', () => {
    state.uploadedRawEntries = state.deduplicatedEntries.slice();
    const count = state.deduplicatedEntries.length;
    const statsEl = document.getElementById('studio-stats');
    if (statsEl) {
      statsEl.classList.remove('hidden');
      statsEl.innerHTML = 'Confirmed <strong>' + count + '</strong> unique items • <strong style="color:var(--neon-green);">0 duplicates remaining</strong>';
    }
    document.getElementById('btn-confirm-dedup').disabled = true;
    document.getElementById('btn-dl-clean-txt').disabled = count === 0;
    document.getElementById('btn-dl-clean-md').disabled = count === 0;
    document.getElementById('studio-dup-list').innerHTML = '<span style="color:var(--neon-green);">✔ Duplicates removed. Ready to download clean .TXT or .MD above.</span>';
    computeBrowserMatches();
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
    computeBrowserMatches(); state.filterOnlyMatches = true; saveSessionState();
    for (const id of state.matchedIds) state.selectedIds.add(id);
    switchPage('COLLECTION'); renderCollection();
  });
  document.getElementById('btn-match-highlight').addEventListener('click', () => {
    computeBrowserMatches(); state.highlightMatches = true; saveSessionState();
    switchPage('COLLECTION'); renderCollection();
  });
  document.getElementById('btn-vector-search').addEventListener('click', runSemanticVectorSearch);
}

