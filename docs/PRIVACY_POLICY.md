# Privacy Policy — Semantic Context Harvester

Semantic Context Harvester is a **100% local-first** Chrome Manifest V3 extension.

- **No Telemetry or External Servers:** The extension sends zero browsing data, tabs, bookmarks, reading list entries, or exported files to the developer or any third party.
- **Local Storage Only:** Domain preferences and page overrides are stored locally in `chrome.storage.local` (and `localStorage` fallback); transient UI state and 2-minute permission-prompt selection restore live strictly in `chrome.storage.session`.
- **Explicit Host Permissions:** Non-active tab content is only read after you explicitly grant Chrome's per-origin optional host permission prompt. Denied origins are never scraped and never fabricated.
- **Zero Remote Code:** All logic executes locally from packaged extension files.
