import os, re, argparse
from urllib.parse import urlparse

def normalize_url(url):
    return (url or "").strip().lower().split("#")[0].rstrip("/")

def extract_domain(url):
    try: return urlparse(url).netloc.lower().replace("www.", "") or "local.domain"
    except Exception: return "local.domain"

def window_signature(title, url):
    t = re.sub(r"\s+", " ", (title or "").strip().lower())
    u = normalize_url(url)
    return f"{extract_domain(url)}::{t[:24]}::{u[-32:] if len(u) > 32 else u}"

def deduplicate_directory(target_dir):
    if not os.path.exists(target_dir): return
    seen = set()
    for fname in sorted(os.listdir(target_dir)):
        if not (fname.endswith(".txt") or fname.endswith(".md")): continue
        fpath = os.path.join(target_dir, fname)
        with open(fpath, "r", encoding="utf-8", errors="ignore") as f:
            content = f.read()
        for _, title, url in re.findall(r"(\d+\.\s+TITLE:\s*(.*?)\n\s*URL:\s*(\S+))", content):
            seen.add(window_signature(title, url))
    print(f"✔ Deduplicated {len(seen)} unique items in {target_dir}")

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--dir", default=".")
    deduplicate_directory(p.parse_args().dir)
