# Store Reviewer Test Instructions (`v4.2.0`)

1. Load `semantic-context-harvester-v4.2.0.zip` unpacked in Chrome (`chrome://extensions` -> Developer mode -> Load unpacked).
2. Open 2–3 tabs on different websites (`example.com`, `wikipedia.org`, `github.com`), click the toolbar icon, select non-active tabs, and click **`.MD`**.
3. Chrome displays one batched optional host-permission prompt (closing the popup). Click **Allow**, reopen the popup within 2 minutes (selection is automatically restored), and click **`.MD`** to download the escaped Markdown dossier.
4. Test **Deny** on an ungranted origin to confirm non-fabricating `Not scraped` output, **Save & Close** to verify the inline `#confirm-bar` (zero native dialogs), and **`.ICS`** to verify deterministic RFC 5545 calendar export.
