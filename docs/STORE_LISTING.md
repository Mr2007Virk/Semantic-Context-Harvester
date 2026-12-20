# Chrome Web Store Listing & Permission Justifications (`v4.2.0`)

## Short Description
Local-first MV3 tab, bookmark, and reading-list harvester with lossless Markdown/TXT export, Deduplication Studio, and RFC 5545 `.ics` calendar export.

## Permission Justifications
| Permission | Justification |
|---|---|
| `tabs` | Lists open browser tabs for selection, search, and user-confirmed tab closing. |
| `activeTab` | Scrapes the currently active tab in the current window on user click without broad host permissions. |
| `scripting` | Extracts meta description, paragraphs, and word count strictly on tabs where the user granted access. |
| `bookmarks` | Reads and optionally removes user-selected bookmarks inside the Bookmarks source view. |
| `readingList` | Reads and optionally removes user-selected Chrome Reading List entries. |
| `storage` | Persists local preferences (`chrome.storage.local`) and transient UI/selection restore state (`chrome.storage.session`). |
| `optional_host_permissions` (`http://*/*`, `https://*/*`) | Requested strictly inside a synchronous user click for specific non-active tab origins; never requested at install time. |
