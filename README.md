# Semantic Context Harvester — Tab & Reading Studio (v4.2.0)

A Chrome Manifest V3 extension (`extension/`) and Node.js CLI (`toolkit/dedupe.js`) for organizing open tabs, bookmarks, and reading-list entries by domain, previewing on-demand page summaries, deduplicating `.txt`/`.md` exports by canonical URL, and scheduling 45-minute RFC 5545 `.ics` or calendar study blocks.

## What It Does
- **Collection View (`#page-collection`):** Groups open `http(s)` tabs, bookmarks, or Chrome Reading List entries by hostname or flat list, with domain/page **Useful** / **Skip** ratings, URL+title+path search (`#search-box`), visible-only batch actions, and inline `#confirm-bar` confirmation.
- **Sideline & Study Scheduler (`#neon-sideline`):** Extracts meta descriptions and lead paragraphs on demand, builds reference search links, and creates 45-minute `.ics` files or Google, Outlook, and Yahoo Calendar links honoring `#cal-offset` (`15m`, `1h`, `3h`, `Tomorrow`).
- **File Studio (`#page-studio`) & CLI (`toolkit/dedupe.js`):** Parses saved `.txt` and `.md` files (including legacy unescaped `.md`), deduplicates via `normalizeUrl` (preserving path case, query, and `#fragment`), compares against browser items, and performs local lexical term matching.

## Install from Release Zip
1. Download `semantic-context-harvester-v4.2.0.zip` from Releases and unzip it.
2. Open `chrome://extensions/` and enable **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder (with `manifest.json` at its root).

## Permissions
| Permission | Justification |
|---|---|
| `tabs` | Lists open tab titles/URLs in Collection view and closes user-confirmed tabs. |
| `bookmarks` | Reads bookmark entries and removes user-confirmed bookmarks. |
| `readingList` | Reads Chrome Reading List entries and removes user-confirmed entries. |
| `storage` | Stores ratings and doc-summary preferences in `chrome.storage.local` and transient UI view state in `chrome.storage.session`. |
| `activeTab` | Allows `scripting.executeScript` summary extraction on the active tab without broad host access. |
| `scripting` | Executes the read-only DOM meta/paragraph extractor when permitted. |
| `optional_host_permissions` (`http://*/*`, `https://*/*`) | Requested synchronously on user click only for non-active tab origins needing summary extraction. |

## Privacy
- Settings (`sch_studio_registry_v4`, `schema_version: 2`, and pre-v2 backup `sch_studio_registry_v4_backup_pre_v2`) stay in `chrome.storage.local` and `localStorage`; transient view state (`sch_ui_session_v1`) stays in `chrome.storage.session`.
- Zero background network calls (`0` `fetch` or `XMLHttpRequest` calls in `extension/*.js`). External search/calendar pages open only when clicked.

## Data Formats
- **`.txt`:** Numbered `TITLE:` / `URL:` blocks (plus `STATUS:`, `SUMMARY:`, and `CONTENT NOTES:` in Collection exports).
- **`.md`:** Host-grouped links using `mdEscapeTitle` and reversible `%28`/`%29` `mdEncodeUrl`; `parseSavedContent` accepts both escaped v4.2.0 and legacy unescaped `.md` files while skipping `>` blockquotes.
- **`.ics`:** RFC 5545 `VCALENDAR` (`DTSTART` + `DTEND` only, `UID`, `DTSTAMP`, CRLF endings, `\`/`;`/`,`/`\n` escaping, and 75-octet UTF-8 folding without splitting multibyte characters).

## Known Limitations

- **First-time host permission prompt:** The first time you export or inspect a non-active tab from a site you have not granted access to, Chrome shows its permission prompt, which closes the extension popup; after you click **Allow**, the grant is saved, so reopen the popup (your selection is restored) and press Save again.
- **`Save & Close` confirmation:** With no `downloads` permission, the extension cannot detect OS save-dialog completion; it starts the download first and asks `"File saved? Close N items now? (<Source>)"` in `#confirm-bar`.
- **Non-active tab permissions:** Non-active tabs need a one-time origin grant from a user click; if denied, items keep title & URL and are marked `Not scraped` in the UI and exports.
- **E2E automation boundary:** Playwright cannot click Chrome's native permission prompt, so `run_e2e.py` injects `127.0.0.1`/`localhost` host permissions into a temp `granted` copy while asserting production `extension/manifest.json` remains untouched (`manifest_clean: true`).

## Development & Testing
Requirements: Node.js 20+, Python 3.11+ with Playwright Chromium, OpenSSL, and Xvfb on headless Linux.
```bash
npm test
node toolkit/dedupe.js input1.md input2.txt --out clean.md --format md
python3 toolkit/tests/e2e/run_e2e.py --ext-dir extension --out /tmp/e2e.json --step final
node toolkit/build-release.js
```

## Version History
- **4.2.0:** Fixed all 10 review defects — (1) shared UMD `formatTxt`/`formatMd`, (2) inline `#confirm-bar` + `UNRATED` label & rating toggle-clear, (3) on-demand `optional_host_permissions` batched synchronously on click + non-fabricating denial notes, (4) canonical `normalizeUrl` & v2 settings migration with backup, (5) visible-only selection & `"X selected (Y hidden)"` counter, (6) safe Markdown escaping/round-trip parser, (7) monotonic stale-summary guard, (8) `#cal-offset` honored in Outlook/Yahoo builders, (9) RFC 5545 `buildICS`, and (10) persisted `page_doc_includes` (1000-cap) & `+ Doc Summaries`.
