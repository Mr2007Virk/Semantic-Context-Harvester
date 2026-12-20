#!/usr/bin/env python3
"""Chromium MV3 E2E test harness for Semantic Context Harvester."""

import argparse
import asyncio
import base64
import hashlib
import html
import http.server
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import TimeoutError as PlaywrightTimeoutError
from playwright.async_api import async_playwright


class MissingTargetError(RuntimeError):
    """Raised when a required DOM element ID or state field is missing."""


HARNESS_INIT_SCRIPT = """
(() => {
  window.__harness = {
    removedTabIds: [],
    removedBookmarkIds: [],
    removedReadingUrls: [],
    events: []
  };
  if (typeof chrome !== 'undefined') {
    if (chrome.tabs && typeof chrome.tabs.remove === 'function') {
      chrome.tabs.remove = async (tabIds) => {
        const arr = Array.isArray(tabIds) ? tabIds : [tabIds];
        window.__harness.removedTabIds.push(...arr);
        window.__harness.events.push({ type: 'tabs.remove', ids: arr, ts: Date.now() });
      };
    }
    if (chrome.bookmarks && typeof chrome.bookmarks.remove === 'function') {
      chrome.bookmarks.remove = async (id) => {
        window.__harness.removedBookmarkIds.push(id);
        window.__harness.events.push({ type: 'bookmarks.remove', id, ts: Date.now() });
      };
    }
    if (chrome.permissions && typeof chrome.permissions.contains === 'function') {
      const _permReq = async (permObj) => {
        const held = await chrome.permissions.contains(permObj);
        window.__harness.events.push({ type: 'permissions.request', permObj, granted: Boolean(held), ts: Date.now() });
        return Boolean(held);
      };
      try { chrome.permissions.request = _permReq; }
      catch (_) { Object.defineProperty(chrome.permissions, 'request', { value: _permReq, configurable: true, writable: true }); }
    }
    if (chrome.readingList && typeof chrome.readingList.removeEntry === 'function') {
      chrome.readingList.removeEntry = async (opts) => {
        window.__harness.removedReadingUrls.push(opts && opts.url);
        window.__harness.events.push({ type: 'readingList.removeEntry', opts, ts: Date.now() });
      };
    }
  }
})();
"""


def snapshot_hashes(root: Path) -> dict:
    return {
        p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(root.rglob("*")) if p.is_file()
    }


def compute_ext_tree_sha256(snap: dict) -> str:
    lines = [f"{rel}:{snap[rel]}" for rel in sorted(snap.keys())]
    return hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()


def inspect_git_state(ext_dir: Path):
    head_res = subprocess.run(["git", "-C", str(ext_dir), "rev-parse", "HEAD"], capture_output=True, text=True)
    git_head = head_res.stdout.strip() if head_res.returncode == 0 else "unknown"
    st_res = subprocess.run(["git", "-C", str(ext_dir), "status", "--porcelain"], capture_output=True, text=True)
    dirty = bool(st_res.stdout.strip()) if st_res.returncode == 0 else True
    return git_head, dirty


def make_key_and_id(keys_dir: Path, prefix: str):
    pem = keys_dir / f"{prefix}_priv.pem"
    der = keys_dir / f"{prefix}_pub.der"
    subprocess.run(["openssl", "genrsa", "-out", str(pem), "2048"], check=True, capture_output=True)
    subprocess.run(["openssl", "rsa", "-in", str(pem), "-pubout", "-outform", "DER", "-out", str(der)], check=True, capture_output=True)
    der_bytes = der.read_bytes()
    key_b64 = base64.b64encode(der_bytes).decode("ascii")
    ext_id = "".join(chr(ord("a") + int(ch, 16)) for ch in hashlib.sha256(der_bytes).hexdigest()[:32])
    return key_b64, ext_id


def build_test_copies(ext_dir: Path, work_dir: Path):
    denied_dir, granted_dir, keys_dir = work_dir / "denied", work_dir / "granted", work_dir / "keys"
    keys_dir.mkdir(parents=True, exist_ok=True)
    shutil.copytree(ext_dir, denied_dir)
    shutil.copytree(ext_dir, granted_dir)

    d_key, d_id = make_key_and_id(keys_dir, "denied")
    g_key, g_id = make_key_and_id(keys_dir, "granted")

    dm = json.loads((denied_dir / "manifest.json").read_text(encoding="utf-8"))
    dm["key"] = d_key
    (denied_dir / "manifest.json").write_text(json.dumps(dm, indent=2), encoding="utf-8")

    gm = json.loads((granted_dir / "manifest.json").read_text(encoding="utf-8"))
    gm["key"] = g_key
    gm["host_permissions"] = ["http://127.0.0.1/*", "http://localhost/*"]
    (granted_dir / "manifest.json").write_text(json.dumps(gm, indent=2), encoding="utf-8")
    return denied_dir, d_id, granted_dir, g_id


def make_html(title: str, desc: str, p1: str, p2: str) -> bytes:
    assert len(p1) > 40 and len(p2) > 40
    return (
        f"<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'>"
        f"<title>{html.escape(title)}</title>"
        f"<meta name='description' content='{html.escape(desc)}'></head>"
        f"<body><main><h1>{html.escape(title)}</h1>"
        f"<p>{html.escape(p1)}</p><p>{html.escape(p2)}</p></main></body></html>"
    ).encode("utf-8")


def start_fixture_server():
    routes = {
        "/Page": make_html(
            "Case Variant Study Guide",
            "Uppercase path variant exploring case-sensitive routing in documentation.",
            "Uppercase path /Page contains primary technical reference material for browser extension architecture.",
            "Preserving URL path case prevents false deduplication collisions across case-sensitive web servers."
        ),
        "/page": make_html(
            "Case Variant Study Guide",
            "Lowercase path variant exploring case-sensitive routing in documentation.",
            "Lowercase path /page represents a completely distinct resource from the uppercase /Page endpoint.",
            "Collapsing path casing merges separate wiki articles and encoded identifiers into a single entry."
        ),
        "/spa": make_html(
            "Client Router Reference",
            "Single-page application documentation using hash-based section routing.",
            "Hash fragment routes such as #overview and #details address separate views inside documentation apps.",
            "Dropping everything after the hash symbol destroys deep links when exporting or deduplicating tabs."
        ),
        "/notes/alpha": make_html(
            "Distributed Systems Note — Consensus",
            "Analysis of Raft leader election and log replication safety.",
            "Distributed consensus protocols guarantee linearizable state machine replication across fault-tolerant nodes.",
            "Leader election timers and quorum intersection rules prevent split-brain commits under network partitions."
        ),
        "/notes/beta": make_html(
            "Distributed Systems Note — Sharding",
            "Analysis of consistent hashing and range-based partition rebalancing.",
            "Horizontal sharding distributes storage load across independent nodes while minimizing cross-shard transactions.",
            "Consistent hashing rings reduce key movement overhead whenever cluster capacity expands or contracts."
        ),
        "/self-driving": make_html(
            "Self-driving cars (2026) [beta]",
            "Field report on autonomous perception stacks, sensor fusion, and safety validation.",
            "Autonomous vehicle perception pipelines combine lidar point clouds with multi-camera transformer backbones.",
            "Closed-loop simulation benchmarks evaluate edge-case planner behavior before public road deployment."
        ),
    }

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = routes.get(urlparse(self.path).path)
            if body is None:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, fmt, *args):
            pass

    class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
        allow_reuse_address = True

    httpd = Server(("127.0.0.1", 0), Handler)
    base = f"http://127.0.0.1:{httpd.server_address[1]}"
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    tail32 = "?ref=shared_tail_32_chars_000001"
    assert len(tail32) == 32
    fx = {
        "base": base,
        "five_tabs": [
            f"{base}/Page",
            f"{base}/page",
            f"{base}/spa#overview",
            f"{base}/spa#details",
            f"{base}/self-driving",
        ],
        "site_c_1": f"{base}/notes/alpha{tail32}",
        "site_c_2": f"{base}/notes/beta{tail32}",
        "sd_title": "Self-driving cars (2026) [beta]",
        "sd_url": f"{base}/self-driving",
    }
    return httpd, fx


class XvfbRunner:
    def __init__(self):
        self.proc = None

    def ensure(self):
        if not os.environ.get("DISPLAY") and shutil.which("Xvfb"):
            self.proc = subprocess.Popen(
                ["Xvfb", ":99", "-screen", "0", "1280x900x24", "-nolisten", "tcp"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            os.environ["DISPLAY"] = ":99"
            time.sleep(0.2)

    def stop(self):
        if self.proc is not None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=3)
            except Exception:
                pass
            self.proc = None


async def req_el(page, selector: str):
    if await page.locator(selector).count() == 0:
        raise MissingTargetError(f"Missing required element {selector}")
    return page.locator(selector).first


async def req_row_by_item_id(page, item_id: str):
    el = page.locator(f"#collection-list [data-id='{item_id}']")
    if await el.count() == 0:
        raise MissingTargetError(f"Missing required element #collection-list [data-id='{item_id}']")
    row = el.first.locator(
        "xpath=ancestor-or-self::*[contains(concat(' ', normalize-space(@class), ' '), ' web-row ')]"
    )
    if await row.count() == 0:
        raise MissingTargetError(f"Missing .web-row container for data-id='{item_id}'")
    return row.first


async def req_state_array(page, field: str):
    if not await page.evaluate("(f) => typeof state !== 'undefined' && Array.isArray(state[f])", field):
        raise MissingTargetError(f"Missing or non-array state.{field}")


async def req_state_set(page, field: str):
    if not await page.evaluate("(f) => typeof state !== 'undefined' && (state[f] instanceof Set)", field):
        raise MissingTargetError(f"Missing or non-Set state.{field}")


async def set_studio_file(file_input, file_path: Path):
    await file_input.set_input_files([])
    await file_input.set_input_files(str(file_path))


async def launch_session(pw, ext_dir: Path, ext_id: str, tab_urls: list, xvfb: XvfbRunner, tmp_root: Path):
    last_err = None
    for idx, use_new_headless in enumerate((True, False)):
        profile_dir = tmp_root / f"prof_{ext_id[:8]}_{idx}"
        profile_dir.mkdir(parents=True, exist_ok=True)
        args = [
            "--no-sandbox",
            "--disable-dev-shm-usage",
            f"--disable-extensions-except={ext_dir}",
            f"--load-extension={ext_dir}",
        ]
        if use_new_headless:
            args.insert(0, "--headless=new")
        else:
            xvfb.ensure()

        ctx = None
        try:
            ctx = await pw.chromium.launch_persistent_context(
                str(profile_dir), headless=False, args=args, accept_downloads=True
            )
            await ctx.add_init_script(HARNESS_INIT_SCRIPT)

            first = ctx.pages[0] if ctx.pages else await ctx.new_page()
            await first.goto(tab_urls[0], wait_until="domcontentloaded")
            opened = [first]
            for u in tab_urls[1:]:
                p = await ctx.new_page()
                await p.goto(u, wait_until="domcontentloaded")
                opened.append(p)
            for pg in list(ctx.pages):
                if pg not in opened and pg.url.startswith("about:blank"):
                    await pg.close()

            pop = await ctx.new_page()
            tel = {
                "page_errors": [],
                "console_errors": [],
                "dialogs": [],
                "downloads": [],
                "dialog_policy": "dismiss",
            }
            pop.on("pageerror", lambda e: tel["page_errors"].append(str(e)))
            pop.on("console", lambda m: tel["console_errors"].append(m.text) if m.type == "error" else None)

            async def _on_dialog(dlg):
                pol = tel["dialog_policy"]
                tel["dialogs"].append({
                    "type": dlg.type,
                    "message": dlg.message,
                    "action": pol,
                    "ts": int(time.time() * 1000),
                })
                await asyncio.sleep(0.015)
                if pol == "accept":
                    await dlg.accept()
                else:
                    await dlg.dismiss()

            pop.on("dialog", lambda d: asyncio.create_task(_on_dialog(d)))
            pop.on("download", lambda dl: tel["downloads"].append(dl))

            await pop.goto(f"chrome-extension://{ext_id}/popup.html", wait_until="domcontentloaded")
            await pop.wait_for_timeout(350)
            if not await pop.evaluate("() => Boolean(window.chrome && chrome.tabs && typeof state !== 'undefined')"):
                raise RuntimeError("Popup loaded without chrome.tabs or global state")

            return ctx, pop, tel, ("headless=new" if use_new_headless else "xvfb-headed")
        except Exception as exc:
            last_err = exc
            if ctx is not None:
                try:
                    await ctx.close()
                except Exception:
                    pass
            shutil.rmtree(profile_dir, ignore_errors=True)
    raise RuntimeError(f"Failed to launch Chromium extension {ext_id}: {last_err}")


async def run_suite(ext_dir: Path, expected_map: dict):
    results, console_errors, modes_used = [], [], {}

    def record(tid: str, name: str, build: str, status: str, detail: str):
        exp = expected_map.get(tid, "UNKNOWN")
        results.append({
            "id": tid,
            "name": name,
            "build": build,
            "expected": exp,
            "status": status,
            "matched_expected": (status == exp),
            "detail": " ".join(str(detail).splitlines()).strip()[:260],
        })

    xvfb = XvfbRunner()
    httpd, fx = start_fixture_server()
    try:
        with tempfile.TemporaryDirectory(prefix="sch_e2e_") as tmp_s:
            tmp_root = Path(tmp_s)
            denied_dir, denied_id, granted_dir, granted_id = build_test_copies(ext_dir, tmp_root)
            up_dir = tmp_root / "uploads"
            up_dir.mkdir(parents=True, exist_ok=True)

            txt_3 = up_dir / "three.txt"
            txt_3.write_text(
                f"1. TITLE: Entry One\n   URL: {fx['base']}/Page\n\n"
                f"2. TITLE: Entry Two\n   URL: {fx['sd_url']}\n\n"
                f"3. TITLE: Entry Three\n   URL: {fx['site_c_1']}\n",
                encoding="utf-8"
            )
            md_legacy = up_dir / "legacy.md"
            md_legacy.write_text(
                f"# Tab & Reading Studio Export\n\n## 127.0.0.1 (1)\n- **[{fx['sd_title']}]({fx['sd_url']})**\n",
                encoding="utf-8"
            )
            txt_site_c = up_dir / "site_c.txt"
            txt_site_c.write_text(
                f"1. TITLE: Distributed Systems Note — Consensus\n   URL: {fx['site_c_1']}\n\n"
                f"2. TITLE: Distributed Systems Note — Sharding\n   URL: {fx['site_c_2']}\n",
                encoding="utf-8"
            )

            async with async_playwright() as p:
                probe = await p.chromium.launch(headless=True)
                chromium_version = probe.version
                await probe.close()

                ctx, pop, tel, mode_d = await launch_session(p, denied_dir, denied_id, fx["five_tabs"], xvfb, tmp_root)
                modes_used["denied"] = mode_d
                try:
                    # T1: Clean .TXT download + content check (3 TITLE: blocks & 3 fixture URLs)
                    three_urls = (f"{fx['base']}/Page", fx["sd_url"], fx["site_c_1"])
                    try:
                        await (await req_el(pop, "#btn-page-studio")).click()
                        await pop.wait_for_timeout(150)
                        finp = await req_el(pop, "#studio-file-input")
                        b_txt = await req_el(pop, "#btn-dl-clean-txt")
                        eb, db = len(tel["page_errors"]), len(tel["downloads"])
                        await set_studio_file(finp, txt_3)
                        await pop.wait_for_timeout(250)
                        if await pop.locator("#btn-confirm-dedup").count() > 0:
                            if not await pop.locator("#btn-confirm-dedup").first.is_disabled():
                                await pop.locator("#btn-confirm-dedup").first.click()
                        await b_txt.click()
                        await pop.wait_for_timeout(450)
                        ne, nd = tel["page_errors"][eb:], tel["downloads"][db:]
                        if not nd or ne:
                            record("T1", "File Studio clean .TXT download & content check", "denied", "FAIL", f"downloads={len(nd)}, pageerrors={ne or 'none'}")
                        else:
                            dlp = await nd[-1].path()
                            body = Path(dlp).read_text(encoding="utf-8") if dlp and Path(dlp).exists() else ""
                            title_blocks = len(re.findall(r"(?m)^\d+\.\s*TITLE:\s+", body))
                            urls_ok = all(u in body for u in three_urls)
                            if title_blocks == 3 and urls_ok:
                                record("T1", "File Studio clean .TXT download & content check", "denied", "PASS", f"Downloaded {nd[-1].suggested_filename} (3 TITLE: blocks & 3 URLs verified)")
                            else:
                                record("T1", "File Studio clean .TXT download & content check", "denied", "FAIL", f"Content mismatch: title_blocks={title_blocks}, urls_ok={urls_ok}")
                    except Exception as exc:
                        record("T1", "File Studio clean .TXT download & content check", "denied", "ERROR", str(exc))

                    # T2: Clean .MD download + content check (3 ](url) links)
                    try:
                        b_md = await req_el(pop, "#btn-dl-clean-md")
                        eb, db = len(tel["page_errors"]), len(tel["downloads"])
                        await b_md.click()
                        await pop.wait_for_timeout(450)
                        ne, nd = tel["page_errors"][eb:], tel["downloads"][db:]
                        if not nd or ne:
                            record("T2", "File Studio clean .MD download & content check", "denied", "FAIL", f"downloads={len(nd)}, pageerrors={ne or 'none'}")
                        else:
                            dlp = await nd[-1].path()
                            body = Path(dlp).read_text(encoding="utf-8") if dlp and Path(dlp).exists() else ""
                            links_ok = all(f"]({u})" in body for u in three_urls)
                            if links_ok:
                                record("T2", "File Studio clean .MD download & content check", "denied", "PASS", f"Downloaded {nd[-1].suggested_filename} (3 ](url) links verified)")
                            else:
                                record("T2", "File Studio clean .MD download & content check", "denied", "FAIL", "Markdown export missing expected ](url) links")
                    except Exception as exc:
                        record("T2", "File Studio clean .MD download & content check", "denied", "ERROR", str(exc))

                    # T3
                    try:
                        await (await req_el(pop, "#btn-page-collection")).click()
                        await req_el(pop, "#collection-list")
                        await req_state_array(pop, "items")
                        await pop.evaluate("() => loadSource('TABS')")
                        await pop.wait_for_timeout(300)
                        rows = await pop.locator("#collection-list .web-row").count()
                        raw_n = await pop.evaluate("() => state.items.length")
                        if rows == 5:
                            record("T3", "Five distinct server tabs render as five Collection rows", "denied", "PASS", f"Rendered {rows}/5 rows")
                        else:
                            record("T3", "Five distinct server tabs render as five Collection rows", "denied", "FAIL", f"Rendered {rows} rows instead of 5 (state.items={raw_n}; collapsed by lossy signature)")
                    except Exception as exc:
                        record("T3", "Five distinct server tabs render as five Collection rows", "denied", "ERROR", str(exc))

                    # T4
                    try:
                        await (await req_el(pop, "#btn-page-studio")).click()
                        finp = await req_el(pop, "#studio-file-input")
                        await set_studio_file(finp, md_legacy)
                        await pop.wait_for_timeout(250)
                        await req_state_array(pop, "uploadedRawEntries")
                        got = await pop.evaluate("() => state.uploadedRawEntries.length ? state.uploadedRawEntries[0].title : null")
                        if got == fx["sd_title"]:
                            record("T4", "Legacy v4.1.0 .md import preserves hyphens and brackets in title", "denied", "PASS", f"Parsed {got!r}")
                        else:
                            record("T4", "Legacy v4.1.0 .md import preserves hyphens and brackets in title", "denied", "FAIL", f"Expected {fx['sd_title']!r}, got {got!r}")
                    except Exception as exc:
                        record("T4", "Legacy v4.1.0 .md import preserves hyphens and brackets in title", "denied", "ERROR", str(exc))

                    # T4b
                    try:
                        await (await req_el(pop, "#btn-page-collection")).click()
                        b_save_md = await req_el(pop, "#btn-save-md")
                        await req_state_array(pop, "items")
                        await req_state_set(pop, "selectedIds")
                        await pop.evaluate("() => loadSource('TABS')")
                        await pop.wait_for_timeout(300)
                        sd_id = await pop.evaluate(
                            "(t) => { const x = state.items.find(i => i.title === t); return x ? String(x.id) : null; }",
                            fx["sd_title"]
                        )
                        if not sd_id:
                            raise MissingTargetError("Self-driving tab missing in state.items")
                        await pop.evaluate("() => { state.selectedIds.clear(); renderCollection(); }")
                        await pop.wait_for_timeout(100)
                        sd_row = await req_row_by_item_id(pop, sd_id)
                        await sd_row.locator("input[type='checkbox']").check()

                        try:
                            async with pop.expect_download(timeout=5000) as dl_info:
                                await b_save_md.click()
                            dl = await dl_info.value
                            dlp = await dl.path()
                        except PlaywrightTimeoutError:
                            dlp = None

                        if not dlp or not Path(dlp).exists() or Path(dlp).stat().st_size == 0:
                            record("T4b", "Collection #btn-save-md export -> Studio upload round-trip preserves title", "denied", "FAIL", "Download missing or empty on #btn-save-md")
                        else:
                            rt_md = up_dir / "roundtrip.md"
                            shutil.copy2(dlp, rt_md)
                            await (await req_el(pop, "#btn-page-studio")).click()
                            finp = await req_el(pop, "#studio-file-input")
                            await set_studio_file(finp, rt_md)
                            await pop.wait_for_timeout(250)
                            await req_state_array(pop, "uploadedRawEntries")
                            rt_got = await pop.evaluate("() => state.uploadedRawEntries.length ? state.uploadedRawEntries[0].title : null")
                            if rt_got == fx["sd_title"]:
                                record("T4b", "Collection #btn-save-md export -> Studio upload round-trip preserves title", "denied", "PASS", f"Round-trip matched {rt_got!r}")
                            else:
                                record("T4b", "Collection #btn-save-md export -> Studio upload round-trip preserves title", "denied", "FAIL", f"Expected {fx['sd_title']!r}, got {rt_got!r}")
                    except Exception as exc:
                        record("T4b", "Collection #btn-save-md export -> Studio upload round-trip preserves title", "denied", "ERROR", str(exc))

                    # T5
                    try:
                        if not await pop.evaluate("() => typeof buildICS === 'function'"):
                            raise MissingTargetError("Missing global function buildICS")
                        ic = await pop.evaluate(r"""() => {
                          const start = new Date('2026-12-20T10:00:00Z');
                          const end   = new Date('2026-12-20T10:45:00Z');
                          const out = buildICS([{
                            summary: 'Study, Session; Plan',
                            description: 'Alpha, Beta; Gamma\nDelta',
                            url: 'http://127.0.0.1/Page',
                            start,
                            end
                          }]);
                          const hasDtend = /^DTEND[:;]/m.test(out);
                          const hasDuration = /^DURATION[:;]/m.test(out);
                          const xorTiming = (hasDtend !== hasDuration);
                          const unfolded = out.replace(/\r?\n[ \t]/g, '');
                          const desc = (unfolded.split(/\r?\n/).find(l => l.startsWith('DESCRIPTION:')) || '');
                          const escC = desc.includes('\\,');
                          const escS = desc.includes('\\;');
                          const escN = /\\n/i.test(desc) && desc.includes('Alpha') && desc.includes('Delta');
                          return { hasDtend, hasDuration, xorTiming, escC, escS, escN };
                        }""")
                        if ic["xorTiming"] and ic["escC"] and ic["escS"] and ic["escN"]:
                            record("T5", "buildICS emits DTEND xor DURATION and escapes , ; newline", "denied", "PASS", "RFC 5545 timing & escaping verified")
                        else:
                            record("T5", "buildICS emits DTEND xor DURATION and escapes , ; newline", "denied", "FAIL", f"DTEND={ic['hasDtend']}, DURATION={ic['hasDuration']}, escaped(,/;\\n)=({ic['escC']}/{ic['escS']}/{ic['escN']})")
                    except Exception as exc:
                        record("T5", "buildICS emits DTEND xor DURATION and escapes , ; newline", "denied", "ERROR", str(exc))

                    # T6-denied
                    try:
                        if not await pop.evaluate("() => typeof scrapeTab === 'function'"):
                            raise MissingTargetError("Missing global function scrapeTab")
                        rd = await pop.evaluate("""async () => {
                          const hasPerm = await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] });
                          const tabs = await chrome.tabs.query({});
                          const t = tabs.find(x => x.url && x.url.startsWith('http://127.0.0.1') && !x.active);
                          if (!t) return { missing: true };
                          const sc = await scrapeTab(t.id);
                          await loadSource('TABS');
                          const it = state.items.find(i => i.rawId === t.id);
                          await openNeonSideline(it);
                          const sideTitle = document.getElementById('side-title').textContent;
                          const sideUrl = document.getElementById('side-url').textContent;
                          const sideSummary = document.getElementById('side-summary').textContent;
                          const txtOut = await formatTxtWithContext([it]);
                          return { hasPerm, sc, titleKept: sideTitle === it.title, urlKept: sideUrl === it.url, sideSummary, txtOut };
                        }""")
                        if rd.get("missing"):
                            raise MissingTargetError("No non-active 127.0.0.1 tab found")
                        sc = rd.get("sc") or {}
                        no_fab = sc.get("scraped") is False and sc.get("denied") is True and not sc.get("paragraphs")
                        ui_ok = rd["titleKept"] and rd["urlKept"] and "Not scraped:" in rd["sideSummary"]
                        exp_ok = "[Not scraped:" in rd["txtOut"]
                        if not rd["hasPerm"] and no_fab and ui_ok and exp_ok:
                            record("T6-denied", "scrapeTab for non-active tab (denied build)", "denied", "PASS", f"Denied cleanly without fabrication; UI & export noted reason ({sc.get('reason')})")
                        else:
                            record("T6-denied", "scrapeTab for non-active tab (denied build)", "denied", "FAIL", f"hasPerm={rd['hasPerm']}, sc={sc}, ui_ok={ui_ok}, exp_ok={exp_ok}")
                    except Exception as exc:
                        record("T6-denied", "scrapeTab for non-active tab (denied build)", "denied", "ERROR", str(exc))

                    # T7
                    try:
                        await (await req_el(pop, "#btn-page-collection")).click()
                        sbox = await req_el(pop, "#search-box")
                        brem = await req_el(pop, "#btn-remove-only")
                        await req_state_array(pop, "items")
                        await req_state_set(pop, "selectedIds")
                        await pop.evaluate("() => { window.__harness.removedTabIds = []; window.__harness.events = []; }")
                        await pop.evaluate("() => loadSource('TABS')")
                        await pop.wait_for_timeout(250)

                        await sbox.fill("")
                        await sbox.dispatch_event("input")
                        await pop.wait_for_timeout(150)

                        chks = pop.locator("#collection-list .web-row input[type='checkbox']")
                        n_chk = await chks.count()
                        if n_chk < 2:
                            raise MissingTargetError(f"Expected >=2 tab rows, found {n_chk}")
                        for i in range(n_chk):
                            await chks.nth(i).check()

                        await sbox.fill("Self-driving")
                        await sbox.dispatch_event("input")
                        await pop.wait_for_timeout(200)

                        vis_ids = await pop.evaluate("() => getVisibleItems().filter(i => state.selectedIds.has(i.id)).map(i => i.rawId)")
                        tel["dialog_policy"] = "accept"
                        await brem.click()
                        await pop.wait_for_timeout(150)
                        if await pop.locator("#confirm-bar").count() > 0 and await pop.locator("#confirm-bar").first.is_visible():
                            await (await req_el(pop, "#btn-confirm-yes")).click()
                        await pop.wait_for_timeout(250)

                        rem_ids = await pop.evaluate("() => window.__harness.removedTabIds.slice()")
                        if sorted(rem_ids) == sorted(vis_ids) and len(vis_ids) > 0:
                            record("T7", "Remove after #search-box filter acts ONLY on visible selected tabs", "denied", "PASS", f"Removed exact visible tab IDs {rem_ids}")
                        else:
                            record("T7", "Remove after #search-box filter acts ONLY on visible selected tabs", "denied", "FAIL", f"Visible selected={vis_ids}, chrome.tabs.remove received={rem_ids}")
                    except Exception as exc:
                        record("T7", "Remove after #search-box filter acts ONLY on visible selected tabs", "denied", "ERROR", str(exc))

                    # T8 (Strict inline #confirm-bar; native dialog -> FAIL "native confirm not allowed")
                    try:
                        await (await req_el(pop, "#btn-page-collection")).click()
                        sbox = await req_el(pop, "#search-box")
                        brem = await req_el(pop, "#btn-remove-only")
                        await req_state_array(pop, "items")
                        await req_state_set(pop, "selectedIds")
                        await sbox.fill("")
                        await sbox.dispatch_event("input")

                        bm_id = await pop.evaluate("""async (url) => {
                          window.__harness.removedBookmarkIds = [];
                          window.__harness.events = [];
                          const c = await chrome.bookmarks.create({ title: 'Harness Test Bookmark', url });
                          return String(c.id);
                        }""", fx["sd_url"])

                        await pop.evaluate("() => loadSource('BOOKMARKS')")
                        await pop.wait_for_timeout(300)

                        bm_item_id = await pop.evaluate(
                            "(cid) => { const it = state.items.find(i => String(i.rawId) === cid); return it ? String(it.id) : null; }",
                            bm_id
                        )
                        if not bm_item_id:
                            raise MissingTargetError(f"Sub-step 1: Bookmark rawId={bm_id} missing in state.items")
                        await pop.evaluate("() => { state.selectedIds.clear(); renderCollection(); }")
                        await pop.wait_for_timeout(100)
                        bm_row = await req_row_by_item_id(pop, bm_item_id)
                        await bm_row.locator("input[type='checkbox']").check()

                        tel["dialog_policy"] = "dismiss"
                        d_idx = len(tel["dialogs"])
                        await brem.click()
                        await pop.wait_for_timeout(250)

                        dlgs_1 = tel["dialogs"][d_idx:]
                        if len(dlgs_1) > 0:
                            record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", "native confirm not allowed")
                        else:
                            has_bar = (await pop.locator("#confirm-bar").count()) > 0
                            bar_vis = await pop.locator("#confirm-bar").first.is_visible() if has_bar else False
                            rem_1 = await pop.evaluate("() => window.__harness.removedBookmarkIds.slice()")

                            if not bar_vis or len(rem_1) > 0:
                                record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", f"Sub-step 2 failed: confirm_bar_visible={bar_vis}, removals_so_far={rem_1}")
                            else:
                                btxt = (await pop.locator("#confirm-bar").first.inner_text()).strip()
                                if not re.search(r"\b1\b", btxt) or "Bookmarks" not in btxt:
                                    record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", f"Sub-step 2 failed: #confirm-bar text {btxt!r} missing r'\\b1\\b' or 'Bookmarks'")
                                else:
                                    await (await req_el(pop, "#btn-confirm-no")).click()
                                    await pop.wait_for_timeout(200)
                                    if len(tel["dialogs"]) > d_idx:
                                        record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", "native confirm not allowed")
                                    else:
                                        rem_2 = await pop.evaluate("() => window.__harness.removedBookmarkIds.slice()")
                                        still_listed = (await pop.locator(f"#collection-list [data-id='{bm_item_id}']").count()) > 0
                                        bar_vis_after_no = await pop.locator("#confirm-bar").first.is_visible()
                                        if len(rem_2) != 0 or not still_listed or bar_vis_after_no:
                                            record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", f"Sub-step 3 failed: removals={rem_2}, row_listed={still_listed}, bar_visible={bar_vis_after_no}")
                                        else:
                                            bm_row2 = await req_row_by_item_id(pop, bm_item_id)
                                            chk2 = bm_row2.locator("input[type='checkbox']")
                                            if not await chk2.is_checked():
                                                await chk2.check()
                                            d_idx2 = len(tel["dialogs"])
                                            await brem.click()
                                            await pop.wait_for_timeout(200)

                                            if len(tel["dialogs"]) > d_idx2:
                                                record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", "native confirm not allowed")
                                            elif not await pop.locator("#confirm-bar").first.is_visible():
                                                record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", "Sub-step 4 failed: #confirm-bar did not re-open")
                                            else:
                                                byes = await req_el(pop, "#btn-confirm-yes")
                                                confirm_ts = await pop.evaluate("() => Date.now()")
                                                await pop.wait_for_timeout(20)
                                                await byes.click()
                                                await pop.wait_for_timeout(250)

                                                rem_3 = await pop.evaluate("() => window.__harness.removedBookmarkIds.map(String)")
                                                if rem_3 != [bm_id]:
                                                    record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", f"Sub-step 4 failed: expected [{bm_id!r}], got {rem_3}")
                                                else:
                                                    remove_ts = await pop.evaluate("""() => {
                                                      const ev = window.__harness.events.find(e => e.type === 'bookmarks.remove');
                                                      return ev ? ev.ts : null;
                                                    }""")
                                                    if confirm_ts is not None and remove_ts is not None and confirm_ts < remove_ts:
                                                        record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "PASS", f"All 5 sub-steps passed (id={bm_id}, confirm_ts={confirm_ts} < remove_ts={remove_ts})")
                                                    else:
                                                        record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "FAIL", f"Sub-step 5 failed: confirm_ts={confirm_ts} not < remove_ts={remove_ts}")
                    except Exception as exc:
                        record("T8", "Bookmark Remove enforces inline #confirm-bar (No=noop, Yes=delete, ts ordered)", "denied", "ERROR", str(exc))

                    # T9
                    try:
                        await (await req_el(pop, "#btn-page-studio")).click()
                        finp = await req_el(pop, "#studio-file-input")
                        await set_studio_file(finp, txt_site_c)
                        await pop.wait_for_timeout(250)
                        await req_state_array(pop, "uploadedRawEntries")
                        await req_state_array(pop, "deduplicatedEntries")
                        cnts = await pop.evaluate("() => ({ raw: state.uploadedRawEntries.length, dedup: state.deduplicatedEntries.length })")
                        if cnts["dedup"] == 2:
                            record("T9", "Site (c) shared 24-title / 32-URL suffix pair keeps 2 unique in state.deduplicatedEntries", "denied", "PASS", f"state.deduplicatedEntries.length={cnts['dedup']}/2")
                        else:
                            record("T9", "Site (c) shared 24-title / 32-URL suffix pair keeps 2 unique in state.deduplicatedEntries", "denied", "FAIL", f"Uploaded {cnts['raw']} distinct URLs, state.deduplicatedEntries.length={cnts['dedup']}")
                    except Exception as exc:
                        record("T9", "Site (c) shared 24-title / 32-URL suffix pair keeps 2 unique in state.deduplicatedEntries", "denied", "ERROR", str(exc))

                    # T9b (clean .TXT export of site_c.txt preserves BOTH distinct site (c) URLs)
                    if "T9b" in expected_map:
                        try:
                            await (await req_el(pop, "#btn-page-studio")).click()
                            finp = await req_el(pop, "#studio-file-input")
                            b_txt = await req_el(pop, "#btn-dl-clean-txt")
                            eb, db = len(tel["page_errors"]), len(tel["downloads"])
                            await set_studio_file(finp, txt_site_c)
                            await pop.wait_for_timeout(250)
                            if await pop.locator("#btn-confirm-dedup").count() > 0:
                                if not await pop.locator("#btn-confirm-dedup").first.is_disabled():
                                    await pop.locator("#btn-confirm-dedup").first.click()
                            await b_txt.click()
                            await pop.wait_for_timeout(450)
                            ne, nd = tel["page_errors"][eb:], tel["downloads"][db:]
                            if not nd or ne:
                                record("T9b", "Clean .TXT export of site (c) pair contains both distinct URLs", "denied", "FAIL", f"downloads={len(nd)}, pageerrors={ne or 'none'}")
                            else:
                                dlp = await nd[-1].path()
                                body = Path(dlp).read_text(encoding="utf-8") if dlp and Path(dlp).exists() else ""
                                has_1 = fx["site_c_1"] in body
                                has_2 = fx["site_c_2"] in body
                                if has_1 and has_2:
                                    record("T9b", "Clean .TXT export of site (c) pair contains both distinct URLs", "denied", "PASS", "Both site (c) URLs present in clean .TXT export")
                                else:
                                    record("T9b", "Clean .TXT export of site (c) pair contains both distinct URLs", "denied", "FAIL", f"Clean .TXT export missing distinct URL (site_c_1={has_1}, site_c_2={has_2})")
                        except Exception as exc:
                            record("T9b", "Clean .TXT export of site (c) pair contains both distinct URLs", "denied", "ERROR", str(exc))

                    # T10 (settings migration in denied build: backup, row-skipped scoping, idempotence)
                    if "T10" in expected_map:
                        try:
                            seeded_orig = {
                                "page_overrides": {
                                    f"{fx['base']}/page": {"status": "skip"},
                                    f"{fx['base']}/spa": {"status": "skip"},
                                }
                            }
                            await pop.evaluate(
                                """async (seeded) => {
                                  localStorage.removeItem('sch_studio_registry_v4');
                                  localStorage.removeItem('sch_studio_registry_v4_backup_pre_v2');
                                  await chrome.storage.local.remove([
                                    'sch_studio_registry_v4',
                                    'sch_studio_registry_v4_backup_pre_v2'
                                  ]);
                                  if (chrome.storage && chrome.storage.session) await chrome.storage.session.clear();
                                  await chrome.storage.local.set({ sch_studio_registry_v4: seeded });
                                }""",
                                seeded_orig
                            )
                            await pop.reload(wait_until="domcontentloaded")
                            for _ in range(12):
                                ready = await pop.evaluate(
                                    "() => typeof state !== 'undefined' && Array.isArray(state.items) && state.items.length >= 5"
                                )
                                if ready:
                                    break
                                await pop.wait_for_timeout(150)

                            await req_el(pop, "#collection-list")
                            await req_state_array(pop, "items")
                            if not await pop.evaluate("() => typeof state !== 'undefined' && Boolean(state.settings)"):
                                raise MissingTargetError("Missing state.settings after reload")

                            mig_check = await pop.evaluate(
                                """async () => {
                                  const st = await chrome.storage.local.get([
                                    'sch_studio_registry_v4',
                                    'sch_studio_registry_v4_backup_pre_v2'
                                  ]);
                                  return {
                                    settings: JSON.parse(JSON.stringify(state.settings)),
                                    stored: st.sch_studio_registry_v4 || null,
                                    backup: st.sch_studio_registry_v4_backup_pre_v2 || null
                                  };
                                }"""
                            )

                            target_urls = {
                                "lower_page": f"{fx['base']}/page",
                                "upper_page": f"{fx['base']}/Page",
                                "spa_ov": f"{fx['base']}/spa#overview",
                                "spa_det": f"{fx['base']}/spa#details",
                            }
                            row_skipped = {}
                            for label, turl in target_urls.items():
                                item_id = await pop.evaluate(
                                    "(u) => { const x = state.items.find(i => i.url === u); return x ? String(x.id) : null; }",
                                    turl
                                )
                                if not item_id:
                                    raise MissingTargetError(f"T10 sub-step b: Missing item for {turl} in state.items")
                                r_loc = await req_row_by_item_id(pop, item_id)
                                row_skipped[label] = await r_loc.evaluate("(el) => el.classList.contains('row-skipped')")

                            b_errs = []
                            if mig_check["settings"].get("schema_version") != 2:
                                b_errs.append(f"schema_version={mig_check['settings'].get('schema_version')}")
                            if mig_check["backup"] != seeded_orig:
                                b_errs.append(f"backup={mig_check['backup']} != seeded")
                            if not row_skipped["lower_page"]:
                                b_errs.append("/page missing row-skipped")
                            if row_skipped["upper_page"]:
                                b_errs.append("/Page unexpectedly has row-skipped")
                            if row_skipped["spa_ov"] or row_skipped["spa_det"]:
                                b_errs.append(f"spa fragments unexpectedly skipped ({row_skipped['spa_ov']}, {row_skipped['spa_det']})")

                            if b_errs:
                                record("T10", "Settings v2 migration, pre_v2 backup, row-skipped scoping & idempotence", "denied", "FAIL", "Sub-step b failed: " + "; ".join(b_errs))
                            else:
                                await pop.reload(wait_until="domcontentloaded")
                                for _ in range(12):
                                    ready2 = await pop.evaluate(
                                        "() => typeof state !== 'undefined' && Array.isArray(state.items) && state.items.length >= 5"
                                    )
                                    if ready2:
                                        break
                                    await pop.wait_for_timeout(150)

                                mig_check_2 = await pop.evaluate(
                                    """async () => {
                                      const st = await chrome.storage.local.get([
                                        'sch_studio_registry_v4',
                                        'sch_studio_registry_v4_backup_pre_v2'
                                      ]);
                                      return {
                                        settings: JSON.parse(JSON.stringify(state.settings)),
                                        backup: st.sch_studio_registry_v4_backup_pre_v2 || null
                                      };
                                    }"""
                                )
                                if mig_check_2["settings"] != mig_check["settings"] or mig_check_2["backup"] != mig_check["backup"]:
                                    record("T10", "Settings v2 migration, pre_v2 backup, row-skipped scoping & idempotence", "denied", "FAIL", "Sub-step c failed: settings or backup changed on second reload")
                                else:
                                    record("T10", "Settings v2 migration, pre_v2 backup, row-skipped scoping & idempotence", "denied", "PASS", "schema_version=2, backup verified, /page skipped only, reload idempotent")
                        except Exception as exc:
                            record("T10", "Settings v2 migration, pre_v2 backup, row-skipped scoping & idempotence", "denied", "ERROR", str(exc))

                    # T11
                    try:
                        await (await req_el(pop, "#btn-page-collection")).click()
                        hb = await req_el(pop, "#btn-hide-skipped")
                        db = await req_el(pop, "#btn-toggle-doc-summary")
                        r0 = await hb.evaluate("(el) => el.classList.contains('active-red')")
                        await hb.click()
                        await pop.wait_for_timeout(200)
                        r1 = await hb.evaluate("(el) => el.classList.contains('active-red')")
                        await hb.click()
                        await pop.wait_for_timeout(200)
                        r2 = await hb.evaluate("(el) => el.classList.contains('active-red')")
                        l0 = (await db.inner_text()).strip()
                        await db.click()
                        await pop.wait_for_timeout(100)
                        l1 = (await db.inner_text()).strip()
                        await db.click()
                        await pop.wait_for_timeout(100)
                        l2 = (await db.inner_text()).strip()
                        if r1 == r0 or r2 != r0:
                            record("T11", "Toolbar toggles update UI (#btn-hide-skipped .active-red, #btn-toggle-doc-summary label)", "denied", "FAIL", f"#btn-hide-skipped active-red did not toggle ({r0}->{r1}->{r2})")
                        elif l1 == l0 or l2 != l0:
                            record("T11", "Toolbar toggles update UI (#btn-hide-skipped .active-red, #btn-toggle-doc-summary label)", "denied", "FAIL", f"#btn-toggle-doc-summary label did not toggle ({l0!r}->{l1!r}->{l2!r})")
                        else:
                            record("T11", "Toolbar toggles update UI (#btn-hide-skipped .active-red, #btn-toggle-doc-summary label)", "denied", "PASS", f"active-red ({r0}->{r1}->{r2}) and label ({l0!r}->{l1!r}) toggled")
                    except Exception as exc:
                        record("T11", "Toolbar toggles update UI (#btn-hide-skipped .active-red, #btn-toggle-doc-summary label)", "denied", "ERROR", str(exc))

                    console_errors.extend(f"[denied:console] {m}" for m in tel["console_errors"])
                    console_errors.extend(f"[denied:pageerror] {m}" for m in tel["page_errors"])
                finally:
                    await ctx.close()

                # GRANTED BUILD: T6-granted
                ctx_g, pop_g, tel_g, mode_g = await launch_session(p, granted_dir, granted_id, fx["five_tabs"], xvfb, tmp_root)
                modes_used["granted"] = mode_g
                try:
                    try:
                        if not await pop_g.evaluate("() => typeof scrapeTab === 'function'"):
                            raise MissingTargetError("Missing global function scrapeTab")
                        rg = await pop_g.evaluate("""async () => {
                          const tabs = await chrome.tabs.query({ currentWindow: true });
                          const t = tabs.find(x => x.url && x.url.startsWith('http://127.0.0.1') && !x.active);
                          if (!t) return { missing: true };
                          return { scraped: await scrapeTab(t.id) };
                        }""")
                        if rg.get("missing"):
                            raise MissingTargetError("No non-active 127.0.0.1 tab found")
                        scg = rg.get("scraped")
                        if scg and len(scg.get("paragraphs", [])) >= 2:
                            record("T6-granted", "scrapeTab for non-active tab (granted build)", "granted", "PASS", f"Scraped {len(scg['paragraphs'])} paragraphs, wordCount={scg.get('wordCount')}")
                        else:
                            record("T6-granted", "scrapeTab for non-active tab (granted build)", "granted", "FAIL", f"Unexpected scrape result: {scg}")
                    except Exception as exc:
                        record("T6-granted", "scrapeTab for non-active tab (granted build)", "granted", "ERROR", str(exc))

                    console_errors.extend(f"[granted:console] {m}" for m in tel_g["console_errors"])
                    console_errors.extend(f"[granted:pageerror] {m}" for m in tel_g["page_errors"])
                finally:
                    await ctx_g.close()

            order = {"T1": 1, "T2": 2, "T3": 3, "T4": 4, "T4b": 5, "T5": 6, "T6-denied": 7, "T6-granted": 8, "T7": 9, "T8": 10, "T9": 11, "T9b": 12, "T10": 13}
            results.sort(key=lambda r: order.get(r["id"], 99))
            return {
                "chromium_version": chromium_version,
                "mode_used": modes_used,
                "builds": {"denied_id": denied_id, "granted_id": granted_id},
                "tests": results,
                "console_errors": console_errors,
            }
    finally:
        httpd.shutdown()
        httpd.server_close()
        xvfb.stop()


def main():
    ap = argparse.ArgumentParser(description="Run Chromium MV3 E2E suite.")
    ap.add_argument("--ext-dir", required=True, help="Path to extension directory")
    ap.add_argument("--out", required=True, help="Output JSON report path")
    ap.add_argument("--step", required=True, help="Step key in expected.json")
    ap.add_argument("--expected", default=str(Path(__file__).resolve().parent / "expected.json"))
    args = ap.parse_args()

    ext_dir = Path(args.ext_dir).resolve()
    out_path = Path(args.out).resolve()
    exp_path = Path(args.expected).resolve()

    if not (ext_dir / "manifest.json").exists():
        print(f"ERROR: manifest.json not found in {ext_dir}", file=sys.stderr)
        sys.exit(2)
    if not exp_path.exists():
        print(f"ERROR: expected.json not found at {exp_path}", file=sys.stderr)
        sys.exit(2)

    all_exp = json.loads(exp_path.read_text(encoding="utf-8"))
    if args.step not in all_exp:
        print(f"ERROR: Unknown --step {args.step!r}. Valid: {sorted(all_exp.keys())}", file=sys.stderr)
        sys.exit(2)

    exp_map = all_exp[args.step]
    before = snapshot_hashes(ext_dir)
    ext_tree_sha256 = compute_ext_tree_sha256(before)
    git_head, dirty = inspect_git_state(ext_dir)

    data = asyncio.run(run_suite(ext_dir, exp_map))

    prod_mf = json.loads((ext_dir / "manifest.json").read_text(encoding="utf-8"))
    manifest_clean = (snapshot_hashes(ext_dir) == before) and ("key" not in prod_mf) and ("host_permissions" not in prod_mf)
    if not manifest_clean:
        print("ERROR: --ext-dir or manifest.json mutated during E2E run!", file=sys.stderr)
        sys.exit(3)

    actual_map = {t["id"]: t["status"] for t in data["tests"]}
    mismatches = []
    for tid, exp_st in exp_map.items():
        act_st = actual_map.get(tid, "MISSING")
        if act_st != exp_st:
            mismatches.append(f"MISMATCH [{args.step}] {tid}: expected={exp_st}, actual={act_st}")
    for tid, act_st in actual_map.items():
        if tid not in exp_map:
            mismatches.append(f"MISMATCH [{args.step}] {tid}: unexpected test (actual={act_st})")

    counts = {"PASS": 0, "FAIL": 0, "ERROR": 0}
    for t in data["tests"]:
        counts[t["status"]] = counts.get(t["status"], 0) + 1

    report = {
        "step": args.step,
        "git_head": git_head,
        "dirty": dirty,
        "manifest_clean": manifest_clean,
        "ext_tree_sha256": ext_tree_sha256,
        "chromium_version": data["chromium_version"],
        "mode_used": data["mode_used"],
        "builds": data["builds"],
        "summary": {
            "total": len(data["tests"]),
            "pass": counts["PASS"],
            "fail": counts["FAIL"],
            "error": counts["ERROR"],
            "mismatches": len(mismatches),
        },
        "tests": data["tests"],
        "mismatches": mismatches,
        "console_errors": data["console_errors"],
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    has_errors = counts["ERROR"] > 0
    if mismatches or has_errors:
        for m in mismatches:
            print(m)
        if has_errors:
            for t in data["tests"]:
                if t["status"] == "ERROR":
                    print(f"ERROR [{args.step}] {t['id']}: {t['detail']}")
        sys.exit(1)

if __name__ == "__main__":
    main()
