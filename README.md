# Semantic-Context-Harvester (`v4.2.0`)

[![CI](https://github.com/Mr2007Virk/Semantic-Context-Harvester/actions/workflows/ci.yml/badge.svg)](https://github.com/Mr2007Virk/Semantic-Context-Harvester/actions/workflows/ci.yml)

**Local-first Manifest V3 browser extension and zero-dependency Node.js CLI for harvesting open tabs, bookmarks, and Chrome Reading List items into lossless Markdown/TXT dossiers, deduplicating saved lists, and exporting RFC 5545 `.ics` study blocks.**

---

## Engineering Dossiers & Independent Proof-of-Work

- **[Engineering Verification & Independent Audit Guide (`docs/VERIFICATION.md`)](docs/VERIFICATION.md)** — Reproducible 4-command verification, `41/41` unit tests, `14/0` Playwright E2E harness, and CI-matched deterministic release ZIP SHA-256.
- **[Privacy Policy (`docs/PRIVACY_POLICY.md`)](docs/PRIVACY_POLICY.md)** — 100% local-first data handling and zero-telemetry guarantee.
- **[Store Listing & Permission Justifications (`docs/STORE_LISTING.md`)](docs/STORE_LISTING.md)** — Exact Manifest V3 permission breakdown and optional host-permission scoping.

---

## What's New in `v4.2.0`

- **Least-Privilege `optional_host_permissions`:** Removed static `<all_urls>` host permissions; non-active tab origins are batched synchronously inside user clicks with automatic 2-minute selection restore if Chrome's prompt dismisses the popup, and non-fabricating `Not scraped` output on denial.
- **Inline `#confirm-bar` & Visible-Only Selection:** Replaced all native `confirm()`/`alert()` dialogs with a keyboard-accessible inline confirmation bar, scoped actions strictly to visible filtered items, and added an export re-entry guard.
- **Lossless Markdown & Pure Node.js Deduplication CLI:** Shared escaped Markdown exporter/parser in `extension/lib.js` and standalone `toolkit/dedupe.js` CLI preserving path case and `#fragment` URL identity.
- **RFC 5545 Calendar Exports:** Deterministic 64-bit FNV-1a UIDs (with in-file collision suffixes), UTC `YYYYMMDDTHHMMSSZ` timestamps (`DTSTART`/`DTEND`), CRLF endings, proper escaping order, and 75-octet UTF-8 folding without splitting multibyte characters.
- **Deterministic Release Packaging:** Zero-dependency `toolkit/build-release.js` and hardened GitHub Actions CI producing byte-identical `semantic-context-harvester-v4.2.0.zip` builds (`41/41` unit tests, `14/0` E2E).

---

## Optional Host Permission Disclosure

> Non-active tab summaries use Chrome `optional_host_permissions` requested strictly when you click an export or inspect action for an ungranted origin. Denied origins are never scraped and never fabricated — items export cleanly with title, URL, and a `Not scraped` note. Zero data leaves your browser.

---

## Architecture & Enforced Engineering Invariants

| Layer | Enforced Invariant |
|---|---|
| **MV3 Permissions** | Static `permissions` (`tabs`, `activeTab`, `scripting`, `bookmarks`, `readingList`, `storage`) with zero static `host_permissions` and zero `downloads` permission; `optional_host_permissions` requested synchronously on user click. |
| **URL Identity & Migration** | `normalizeUrl()` preserves path case and `#fragment`; schema v1 -> v2 migration writes pre-migration snapshots (`_backup_pre_v2`) to both storages and aborts cleanly with tagged `[sch]` warnings on backup failure. |
| **Concurrency & Race Guards** | Monotonic `createRequestGuard()` tokens protect both sideline scraping and `loadSource()` source switching; `exportInFlight` prevents double-click duplicate downloads/confirm bars. |
| **Storage Isolation** | Persistent preferences live in `chrome.storage.local`; transient UI state (`sch_ui_session_v1`) and 2-minute prompt selection restore (`sch_pending_perm`) live strictly in `chrome.storage.session`. |
| **RFC 5545 & Pure ZIP** | `buildICS()` emits UTC `Z` dates, CRLF line endings, 75-octet UTF-8 folding, and deterministic 64-bit UIDs; `toolkit/build-release.js` packages `extension/` runtime files only (`manifest.json` at zip root). |

---

## Honest Scope & Known Limitations

- **First-time host permission prompt:** The first time you export or inspect a non-active tab from a site you have not granted access to, Chrome shows its permission prompt, which closes the extension popup; after you click **Allow**, the grant is saved, so reopen the popup within 2 minutes (your selection is restored) and press Save again.
- **`Save & Close` confirmation:** With no `downloads` permission, the extension cannot detect OS save-dialog completion; it starts the download first and asks `"File saved? Close N items now? (<Source>)"` in `#confirm-bar`.
- **Non-active tab permissions:** Non-active tabs need a one-time origin grant from a user click; if denied, items keep title & URL and are marked `Not scraped` in the UI and exports.
- **E2E automation boundary:** Playwright cannot click Chrome's native permission prompt, so `run_e2e.py` injects `127.0.0.1`/`localhost` host permissions into a temp copy while asserting production `extension/manifest.json` remains untouched (`manifest_clean: true`).

---

## Verify Locally in 4 Commands

```bash
npm test
node toolkit/dedupe.js --help
node toolkit/build-release.js
python3 toolkit/tests/e2e/run_e2e.py --ext-dir extension --step final
```

---

## Live `v4.2.0` Visual Proofs

[![v4.2.0 Walkthrough](docs/proof/00_walkthrough.gif)](docs/proof/00_walkthrough.gif)

| `v4.2.0` Live Capture | Embedded Preview |
|---|---|
| Collection Popup (`Tabs / Bookmarks / Reading List`) | ![Collection Popup](docs/proof/01_collection_popup.png) |
| Sideline Inspector & Calendar Export | ![Sideline Inspector](docs/proof/02_sideline_inspector.png) |
| Inline `#confirm-bar` (Zero Native Dialogs) | ![Inline Confirm Bar](docs/proof/03_inline_confirm_bar.png) |
| Deduplication Studio | ![Deduplication Studio](docs/proof/04_dedup_studio.png) |

---

## Unpacked Installation (Chrome / Edge Developer Mode)

1. Download `semantic-context-harvester-v4.2.0.zip` from the [Latest Release](https://github.com/Mr2007Virk/Semantic-Context-Harvester/releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.

## Privacy Policy, Store Listing & Reviewer Notes

- **Privacy Policy:** [`docs/PRIVACY_POLICY.md`](docs/PRIVACY_POLICY.md)
- **Store Listing & Permission Justifications:** [`docs/STORE_LISTING.md`](docs/STORE_LISTING.md)
- **Store Reviewer Test Instructions:** [`docs/SUBMISSION_NOTES.md`](docs/SUBMISSION_NOTES.md)
