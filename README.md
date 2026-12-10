# Semantic Context Harvester — Tab & Reading Studio (v4.0)

A high-contrast, minimalist Chrome workspace organizer (`#000000` Pitch Black, `#FFFFFF` Crisp White, `#00FF88` Neon Green, and `#FF2A54` Neon Red) that groups your Open Tabs, Bookmarks, and Reading Lists by website, illuminates a live sideline summary drawer on hover, cleans duplicate links across `.txt`/`.md` files, and schedules 1-click reading reminders.

---

## 📂 Clean Two-Folder Repository Structure

To keep the browser extension 100% pure and ready for instant use while preserving our full engineering & testing suite, this repository is organized into **two top-level directories**:

* **`/extension` (Pure Chrome Extension — Load This Folder in Chrome):** Contains *only* `manifest.json`, `popup.html`, `popup.js`, and `icon.png`. Zero extra scripts or test files inside.
* **`/toolkit` (Engineering Suite, Edge APIs, CLI Utilities & Visual Proofs):** Contains our Node.js TAP unit tests (`/toolkit/tests`), Python CLI deduplication & directory mapping utilities (`/toolkit/scripts`), Next.js Vercel Edge Runtime routes, and Playwright visual proof-of-work screenshots (`/toolkit/assets`).

---

## ✨ Everyday User Guide & Core Features

1. **Compact 2-Page Studio (`460px × 520px`):**
   * **Page 1 (`1. Collection`):** Browse **Tabs**, **Bookmarks**, or **Reading List** grouped by website or as a flat list. Check an entire website header or individual rows, then click **Save & Close** to export a numbered `.txt` or `.md` file and close the tabs immediately.
   * **Page 2 (`2. File Studio`):** Drop one or multiple `.txt` or `.md` files to remove duplicates *within* and *across* files, match uploaded lists against open browser tabs (`Title or URL`, `Title Only`, `URL Only`), or run a **Semantic Concept Search** across your open tabs.
2. **Useful (`#00FF88`) vs. Skip (`#FF2A54`) Website Memory:** Mark high-value domains as **Useful** (auto-extracts live summaries on hover) and entertainment/background sites as **Skip** (saves title & URL only), with single-page overrides and a 1-click **Hide Skipped** filter.
3. **Sideline Preview & 45m Calendar Reminders on Hover:** Hover over or click any page to slide out the right-hand sideline drawer with live extracted article paragraphs, 1-click **Google / Wikipedia / Reddit / Domain** lookups, and **45-minute study blocks** for `.ICS` (Apple/Desktop), **Google Calendar**, **Outlook Web**, and **Yahoo Calendar**.

### 🚀 30-Second Installation
1. Download or `git clone` this repository.
2. Open `chrome://extensions/` in Google Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the **`/extension`** folder inside this repository (press `Alt+S` anytime to open).

---

## 📸 Visual Telemetry & Proofs of Work

### 1. Website Grouping, Bulk Checkboxes & 4-Color Studio UI (`1. Collection`)
![Collection View](toolkit/assets/baseline_telemetry.png)

### 2. Live Sideline Summary Drawer, Web Lookups & Calendar Reminders on Hover
![Sideline Drawer](toolkit/assets/mediator_active_teal.png)

### 3. File Studio: Multi-File Duplicate Cleaner, Browser Tab Matcher & Semantic Search (`2. File Studio`)
![File Studio](toolkit/assets/turbo_crimson_profile.png)

---

## 🛠️ Systems Engineering & Architecture Specification (For Developers)

### 1. Data-Flow & State-Isolation Pipeline
```text
[Browser Session: Tabs / Bookmarks / ReadingList]
       │
       ▼
[Prefix-to-Suffix Window Reconciler] ──► Prevents virtual-scroll & hash collisions
       │
       ▼
[Scoped Storage Registry (chrome.storage.local + localStorage fallback)]
       ├── domain_preferences[hostname] = { status: 'informative' | 'skip' }
       └── page_overrides[normalizedUrl] = { status: 'informative' | 'skip' }
       │
       ├──► [Useful: ON]  ──► chrome.scripting.executeScript DOM Parser + /api/director Edge Hydration
       └──► [Useful: OFF] ──► Zero-Overhead Metadata-Only Intake
       │
       ▼
[Outputs: Numbered .TXT | Categorized .MD | RFC-5545 .ICS | Cloud Calendar Deep-Links]
```

### 2. Ordered Prefix-to-Suffix Window Reconciliation (`Rule 4`)
Naive URL or title prefix hashing fails when web apps append dynamic query hashes or share common title prefixes. Both `extension/popup.js` and `toolkit/scripts/workspace_dedup.py` compute a deterministic composite signature:
```text
signature = f"{normalized_hostname}::{normalized_title[:24]}::{normalized_url_without_hash[-32:]}"
```

### 3. Vercel Edge Runtime & Offline Guest-Mode Fallback
* `toolkit/scripts/api_director_edge.js`: Next.js Edge Runtime route (`/api/director`) that hydrates hovered page telemetry using Vercel Labs streaming headers (`x-edge-runtime: vercel-labs-stream`). When offline or running locally without `.env` keys, `popup.js` automatically falls back to `GUEST LOCAL` mode.
* `toolkit/scripts/api_vector_search.js`: Edge serverless endpoint (`/api/vector-search`) for semantic cosine-similarity tab ranking, paired with an in-browser lexical-vector fallback in Page 2 (`File Studio`).

### 4. CLI Toolkit & Automated Verification Commands
```bash
# 1. Run cross-file & in-file deduplication across a local notes directory
python toolkit/scripts/workspace_dedup.py --dir ./your_notes_folder

# 2. Generate an ASCII architecture tree of the repository
python toolkit/scripts/tree_mapper.py --dir .

# 3. Audit generated visual proof-of-work PNGs
python toolkit/scripts/visual_telemetry_audit.py
```

---

## 📄 License
Licensed under the MIT License — Copyright (c) 2026 Japneet Singh (`Mr2007Virk`). See `LICENSE` for details.